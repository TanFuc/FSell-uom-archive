import { ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { PrismaService } from '../prisma/prisma.service'
import { RedisService } from '../redis/redis.service'
import { CustomerAuthService } from './customer-auth.service'
import { UpdateCustomerProfileDto } from './dto/customer-profile.dto'

describe('CustomerAuthService shipping addresses', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    transformOptions: { enableImplicitConversion: true },
  })
  const parse = (input: object): Promise<UpdateCustomerProfileDto> =>
    pipe.transform(input, { type: 'body', metatype: UpdateCustomerProfileDto })

  const findFirst = jest.fn()
  const update = jest.fn()
  const service = new CustomerAuthService(
    { customer: { findFirst, update } } as unknown as PrismaService,
    {} as unknown as RedisService,
    {} as unknown as JwtService,
    {} as unknown as ConfigService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('auto-normalizes legacy phone and address in getProfile', async () => {
    findFirst.mockResolvedValue({
      id: 'cust_1',
      email: 'user@example.com',
      fullName: 'Nguyen Van A',
      phone: '0901234567',
      address: '123 Le Loi, Q1, TP.HCM',
      shippingAddresses: null,
      avatarUrl: null,
      authProvider: 'LOCAL',
      createdAt: new Date(),
    })

    const profile = await service.getProfile('cust_1')
    expect(profile.shippingAddresses).toEqual([
      {
        id: 'primary',
        label: 'Mặc định',
        recipientName: 'Nguyen Van A',
        phone: '0901234567',
        address: '123 Le Loi, Q1, TP.HCM',
        isDefault: true,
      },
    ])
  })

  it('saves multiple shipping addresses and syncs default phone/address', async () => {
    findFirst.mockResolvedValue({
      id: 'cust_1',
      fullName: 'Nguyen Van A',
      phone: '0901234567',
      address: 'Old Address',
      shippingAddresses: null,
    })

    const dto = await parse({
      fullName: 'Nguyen Van A',
      shippingAddresses: [
        {
          id: 'home',
          label: 'Nhà riêng',
          recipientName: 'Nguyen Van A',
          phone: '0901234567',
          address: '123 Le Loi, Q1',
          isDefault: false,
        },
        {
          id: 'office',
          label: 'Văn phòng',
          recipientName: 'Nguyen Van B',
          phone: '0988777666',
          address: '456 Nguyen Hue, Q1',
          isDefault: true,
        },
      ],
    })

    update.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'cust_1',
        email: 'user@example.com',
        fullName: data.fullName,
        phone: data.phone,
        address: data.address,
        shippingAddresses: data.shippingAddresses,
        avatarUrl: null,
        authProvider: 'LOCAL',
        createdAt: new Date(),
      }),
    )

    const result = await service.updateProfile('cust_1', dto)
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          phone: '0988777666',
          address: '456 Nguyen Hue, Q1',
        }),
      }),
    )
    expect(result.shippingAddresses).toHaveLength(2)
    expect(result.shippingAddresses.filter((item) => item.isDefault)).toHaveLength(1)
    expect(result.shippingAddresses[1].isDefault).toBe(true)
  })

  it('rejects shipping address items missing phone or address', async () => {
    findFirst.mockResolvedValue({
      id: 'cust_1',
      fullName: 'Nguyen Van A',
      phone: null,
      address: null,
      shippingAddresses: [],
    })

    const dto = await parse({
      shippingAddresses: [
        {
          id: 'bad',
          recipientName: 'Nguyen Van A',
          phone: '   ',
          address: '123 Le Loi',
          isDefault: true,
        },
      ],
    })

    await expect(service.updateProfile('cust_1', dto)).rejects.toMatchObject({ status: 400 })
  })
})
