import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { JwtAuthGuard, RolesGuard } from '../auth/guards'
import { PrismaService } from '../prisma/prisma.service'
import { RedisService } from '../redis/redis.service'
import { UpdatePaymentSettingsDto } from './dto/payment-settings.dto'
import { SettingsService } from './settings.service'
import { SettingsController } from './settings.controller'

describe('payment settings updates', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    transformOptions: { enableImplicitConversion: true },
  })
  const parse = (input: object): Promise<UpdatePaymentSettingsDto> =>
    pipe.transform(input, { type: 'body', metatype: UpdatePaymentSettingsDto })
  const template = { id: 'order', name: 'Order', content: 'UOM {orderNumber}' }
  const lookup = jest.fn()
  const upsert = jest.fn()
  const invalidate = jest.fn()
  const service = new SettingsService(
    { paymentSettings: { findUnique: lookup, upsert } } as unknown as PrismaService,
    { del: invalidate } as unknown as RedisService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    lookup.mockResolvedValue({ transferTemplates: [template], activeTemplateId: 'order' })
  })

  it('accepts a complete payload for initial creation and later updates', async () => {
    const data = {
      bankId: 'VCB',
      bankName: 'Vietcombank',
      accountNumber: '0123456789',
      accountHolder: 'UOM',
      transferInstruction: 'Branch',
      qrCodeUrl: '/uploads/qr.png',
      note: 'Note',
      transferTemplates: [template],
      activeTemplateId: 'order',
    }
    await service.updatePaymentSettings(await parse(data), 'admin')
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { id: 'singleton', ...data, syncUnpaidOrdersToSapo: false, updatedBy: 'admin' },
        update: { ...data, updatedBy: 'admin' },
      }),
    )
    expect(invalidate).toHaveBeenCalledWith('payment_settings')
  })

  it('preserves omitted fields during a partial update', async () => {
    await service.updatePaymentSettings(await parse({ transferInstruction: 'New note' }), 'admin')
    expect(upsert.mock.calls[0][0].update).toEqual({
      transferInstruction: 'New note',
      updatedBy: 'admin',
    })
  })

  it('accepts an empty update without clearing fields', async () => {
    await service.updatePaymentSettings(await parse({}), 'admin')
    expect(upsert.mock.calls[0][0].update).toEqual({ updatedBy: 'admin' })
  })

  it.each([
    { transferTemplates: template },
    { transferTemplates: [{ id: 'order', name: 'Order' }] },
    { transferTemplates: [{ ...template, content: 123 }] },
    { transferTemplates: [{ ...template, extra: true }] },
    { accountNumber: 123456789 },
    { unexpected: 'field' },
  ])('rejects invalid payload %j', async (input) => {
    await expect(parse(input)).rejects.toMatchObject({ status: 400 })
  })

  it('checks a selection against existing templates during a partial update', async () => {
    await service.updatePaymentSettings(await parse({ activeTemplateId: 'order' }), 'admin')
    expect(upsert.mock.calls[0][0].update.activeTemplateId).toBe('order')
    await expect(
      service.updatePaymentSettings(await parse({ activeTemplateId: 'missing' })),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('clears the selection when the previously selected template is removed', async () => {
    await service.updatePaymentSettings(await parse({ transferTemplates: [] }), 'admin')
    expect(upsert.mock.calls[0][0].update).toMatchObject({
      transferTemplates: [],
      activeTemplateId: null,
    })
  })

  describe('HTTP contract', () => {
    let app: INestApplication
    beforeAll(async () => {
      const module = await Test.createTestingModule({
        controllers: [SettingsController],
        providers: [{ provide: SettingsService, useValue: service }],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (context: import('@nestjs/common').ExecutionContext) => {
            const req = context.switchToHttp().getRequest()
            if (req.headers.authorization !== 'Bearer test-admin') return false
            req.user = { sub: 'admin' }
            return true
          },
        })
        .overrideGuard(RolesGuard)
        .useValue({ canActivate: () => true })
        .compile()
      app = module.createNestApplication()
      app.useGlobalPipes(pipe)
      await app.listen(0, '127.0.0.1')
    })

    afterAll(() => app.close())

    it('accepts PUT with changed fields and rejects missing authentication and malformed templates', async () => {
      upsert.mockResolvedValue({ bankName: 'Vietcombank' })
      const endpoint = `${await app.getUrl()}/settings/payment`
      const put = (body: object, authenticated = true) =>
        fetch(endpoint, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(authenticated && { Authorization: 'Bearer test-admin' }),
          },
          body: JSON.stringify(body),
        })
      expect((await put({}, false)).status).toBe(403)
      const saved = await put({ bankName: 'Vietcombank' })
      expect(saved.status).toBe(200)
      expect(await saved.json()).toEqual({ bankName: 'Vietcombank' })
      expect((await put({ transferTemplates: [{ id: 'order' }] })).status).toBe(400)
      expect(upsert).toHaveBeenCalledTimes(1)
    })
  })
})
