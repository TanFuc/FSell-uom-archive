import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { PrismaService } from '../prisma/prisma.service'
import { RedisService } from '../redis/redis.service'
import { CustomerAuthService } from './customer-auth.service'

describe('CustomerAuthService append-only shipping address history', () => {
  const customerFindFirst = jest.fn()
  const customerUpdate = jest.fn()
  const addrFindMany = jest.fn()
  const addrFindFirst = jest.fn()
  const addrCount = jest.fn()
  const addrCreate = jest.fn()
  const addrUpdate = jest.fn()
  const addrUpdateMany = jest.fn()
  const addrDelete = jest.fn()

  const txMock = {
    customerShippingAddress: {
      findMany: addrFindMany,
      findFirst: addrFindFirst,
      count: addrCount,
      create: addrCreate,
      update: addrUpdate,
      updateMany: addrUpdateMany,
      delete: addrDelete,
    },
  }

  const prismaMock = {
    customer: { findFirst: customerFindFirst, update: customerUpdate },
    customerShippingAddress: txMock.customerShippingAddress,
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<any>) => fn(txMock)),
  }

  const service = new CustomerAuthService(
    prismaMock as unknown as PrismaService,
    {} as unknown as RedisService,
    {} as unknown as JwtService,
    {} as unknown as ConfigService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('ignores incomplete legacy customer phone when address is empty', async () => {
    customerFindFirst.mockResolvedValue({
      id: 'cust_1',
      email: 'fuc@example.com',
      fullName: 'Fuc Nguyen',
      phone: '0774455659',
      address: '',
      shippingAddresses: null,
      avatarUrl: null,
      authProvider: 'LOCAL',
      createdAt: new Date(),
    })
    addrFindMany.mockResolvedValue([])
    addrCount.mockResolvedValue(0)

    const profile = await service.getProfile('cust_1')
    expect(profile.shippingAddresses).toEqual([])
    expect(addrCreate).not.toHaveBeenCalled()
  })

  it('creates a BRAND NEW record on update and archives the old one (never overwrites or hard-deletes)', async () => {
    addrFindFirst.mockResolvedValue({
      id: 'addr_v1',
      customerId: 'cust_1',
      label: 'Nhà cũ',
      recipientName: 'Fuc Nguyen',
      phone: '0774455659',
      address: '10 Le Loi',
      isDefault: true,
      deletedAt: null,
    })
    addrCreate.mockResolvedValue({
      id: 'addr_v2',
      customerId: 'cust_1',
      label: 'Nhà mới',
      recipientName: 'Fuc Nguyen',
      phone: '0999888777',
      address: '20 Nguyen Hue',
      isDefault: true,
      previousId: 'addr_v1',
      action: 'UPDATED',
    })
    addrCount.mockResolvedValue(1)
    addrFindMany.mockResolvedValue([
      {
        id: 'addr_v2',
        label: 'Nhà mới',
        recipientName: 'Fuc Nguyen',
        phone: '0999888777',
        address: '20 Nguyen Hue',
        isDefault: true,
      },
    ])
    customerUpdate.mockResolvedValue({})

    const res = await service.updateShippingAddress('cust_1', 'addr_v1', {
      label: 'Nhà mới',
      recipientName: 'Fuc Nguyen',
      phone: '0999888777',
      address: '20 Nguyen Hue',
      isDefault: true,
    })

    expect(addrCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          previousId: 'addr_v1',
          action: 'UPDATED',
          phone: '0999888777',
          address: '20 Nguyen Hue',
        }),
      }),
    )
    expect(addrUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'addr_v1' },
        data: expect.objectContaining({
          isDefault: false,
          replacedById: 'addr_v2',
          deletedAt: expect.any(Date),
        }),
      }),
    )
    expect(addrDelete).not.toHaveBeenCalled()
    expect(res.address.id).toBe('addr_v2')
  })

  it('soft-deletes on deleteShippingAddress and never hard-deletes from DB', async () => {
    addrFindFirst
      .mockResolvedValueOnce({
        id: 'addr_v2',
        customerId: 'cust_1',
        isDefault: true,
        deletedAt: null,
      })
      .mockResolvedValueOnce(null)
    addrFindMany.mockResolvedValue([])
    customerUpdate.mockResolvedValue({})

    await service.deleteShippingAddress('cust_1', 'addr_v2')

    expect(addrUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'addr_v2' },
        data: expect.objectContaining({
          isDefault: false,
          action: 'DELETED',
          deletedAt: expect.any(Date),
        }),
      }),
    )
    expect(addrDelete).not.toHaveBeenCalled()
  })

  it('rejects text or non-Vietnamese phone numbers and normalizes +84 format', async () => {
    customerFindFirst.mockResolvedValue({ id: 'cust_1', fullName: 'Fuc Nguyen' })

    await expect(
      service.createShippingAddress('cust_1', {
        recipientName: 'Fuc Nguyen',
        phone: 'abc1234567',
        address: '10 Le Loi',
      }),
    ).rejects.toMatchObject({ status: 400 })

    await expect(
      service.createShippingAddress('cust_1', {
        recipientName: 'Fuc Nguyen',
        phone: '012312321312312',
        address: '10 Le Loi',
      }),
    ).rejects.toMatchObject({ status: 400 })

    addrCount.mockResolvedValue(0)
    addrCreate.mockResolvedValue({
      id: 'addr_vn',
      label: null,
      recipientName: 'Fuc Nguyen',
      phone: '0912345678',
      address: '10 Le Loi',
      isDefault: true,
      action: 'CREATED',
    })
    addrFindMany.mockResolvedValue([
      {
        id: 'addr_vn',
        label: null,
        recipientName: 'Fuc Nguyen',
        phone: '0912345678',
        address: '10 Le Loi',
        isDefault: true,
      },
    ])
    customerUpdate.mockResolvedValue({})

    const created = await service.createShippingAddress('cust_1', {
      recipientName: 'Fuc Nguyen',
      phone: '+84 912 345 678',
      address: '10 Le Loi',
    })
    expect(created.address.phone).toBe('0912345678')
  })
})
