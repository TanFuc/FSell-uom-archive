import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PrismaService } from '../prisma/prisma.service'
import { SapoService } from '../sapo/sapo.service'
import { RedisService } from '../redis/redis.service'
import { MailService } from '../mail/mail.service'
import { UploadService } from '../upload/upload.service'
import { CreateOrderCheckoutDto } from './dto/create-order.dto'
import {
  isValidVietnamesePhone,
  normalizeVietnamesePhone,
  VN_PHONE_ERROR_MESSAGE,
} from '../common/utils/vn-phone.util'
import { CreateFulfillmentDto } from './dto/create-fulfillment.dto'
import { createOrderAccessToken, matchesOrderAccessToken } from './order-access'

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly sapoService: SapoService,
    private readonly redisService: RedisService,
    private readonly mailService: MailService,
    private readonly uploadService: UploadService,
    private readonly configService: ConfigService,
  ) {}

  private getOrderAccessSecret(): string {
    const secret = this.configService.get<string>('ORDER_ACCESS_SECRET') || this.configService.get<string>('JWT_ACCESS_SECRET')
    if (!secret) throw new ServiceUnavailableException('Chưa cấu hình secret truy cập đơn hàng')
    return secret
  }

  extractUserFromRequest(req?: any): { id?: string; email?: string; role?: string } | null {
    if (!req) return null
    if (req.user?.id) return req.user

    const authHeader = req.headers?.authorization || req.headers?.Authorization
    const cookieToken = req.cookies?.customer_access_token || req.cookies?.customerAccessToken || req.cookies?.accessToken
    const rawToken = authHeader && typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.replace(/^bearer\s+/i, '').trim()
      : cookieToken

    if (rawToken && typeof rawToken === 'string') {
      try {
        const jwt = require('jsonwebtoken')
        const secret = this.configService.get<string>('JWT_ACCESS_SECRET')
        if (secret) {
          const payload = jwt.verify(rawToken, secret) as any
          if (payload?.sub) {
            return {
              id: payload.sub,
              email: payload.email,
              role: payload.role || (payload.type === 'CUSTOMER' ? 'CUSTOMER' : undefined),
            }
          }
        }
      } catch {}
    }
    return null
  }

  private assertPaymentAccess(
    orderId: string,
    token?: string,
    customerId?: string,
    user?: any,
    customerEmail?: string,
    orderNumber?: string,
  ): void {
    if (matchesOrderAccessToken(orderId, this.getOrderAccessSecret(), token, orderNumber)) {
      return
    }
    if (user?.id && customerId && user.id === customerId) {
      return
    }
    if (
      user?.email &&
      customerEmail &&
      user.email.toLowerCase() === customerEmail.toLowerCase()
    ) {
      return
    }
    if (user?.role === 'ADMIN' || user?.role === 'MANAGER') {
      return
    }
    throw new ForbiddenException('Liên kết xác nhận chuyển khoản không hợp lệ')
  }

  async assertPublicOrderAccess(identifier: string, token?: string, reqOrUser?: any): Promise<void> {
    const cleanId = (identifier || '').trim()
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [
          { id: cleanId },
          { orderNumber: cleanId },
          { orderNumber: cleanId.toUpperCase() },
        ],
        deletedAt: null,
      },
      select: { id: true, orderNumber: true, customerId: true, customerEmail: true },
    })
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng')
    const user = reqOrUser?.id ? reqOrUser : this.extractUserFromRequest(reqOrUser)
    this.assertPaymentAccess(
      order.id,
      token?.trim(),
      order.customerId ?? undefined,
      user,
      order.customerEmail ?? undefined,
      order.orderNumber,
    )
  }

  /**
   * Tạo đơn hàng từ giỏ hàng (Cart to Order), Soft-delete giỏ hàng, và bắn sang Sapo
   */
  async checkout(dto: CreateOrderCheckoutDto, customerId?: string) {
    const accessSecret = this.getOrderAccessSecret()
    const paymentSettings = await this.prisma.paymentSettings.findUnique({
      where: { id: 'singleton' },
    })
    if (!paymentSettings?.qrCodeUrl && !(paymentSettings?.bankName && paymentSettings?.accountNumber)) {
      throw new BadRequestException('Cửa hàng chưa cấu hình mã QR hoặc tài khoản chuyển khoản')
    }
    // 1. Tìm giỏ hàng hiện tại (chưa soft-delete)
    const cart = await this.prisma.cart.findFirst({
      where: {
        id: dto.cartId,
        deletedAt: null,
      },
      include: {
        items: {
          where: { deletedAt: null },
          include: { product: true },
        },
      },
    })

    if (!cart || cart.items.length === 0) {
      throw new BadRequestException('Giỏ hàng trống hoặc đã được xử lý')
    }

    // 2. Lọc các sản phẩm được chọn để đặt hàng (nếu khách chọn cụ thể qua checkbox)
    const itemsToOrder =
      dto.itemIds && dto.itemIds.length > 0
        ? cart.items.filter((item) => dto.itemIds!.includes(item.id))
        : cart.items

    if (itemsToOrder.length === 0) {
      throw new BadRequestException('Vui lòng chọn ít nhất một sản phẩm để đặt hàng')
    }

    // 3. Xác thực đầy đủ họ tên, số điện thoại (đúng định dạng SĐT Việt Nam), địa chỉ và tự động lấy email từ tài khoản khách hàng
    const customerName = (dto.customerName || '').trim()
    const phoneNumber = normalizeVietnamesePhone(dto.phoneNumber || '')
    const shippingAddress = (dto.shippingAddress || '').trim()

    if (!customerName || !phoneNumber || !shippingAddress) {
      throw new BadRequestException(
        'Vui lòng điền đầy đủ họ tên người nhận, số điện thoại và địa chỉ giao hàng',
      )
    }
    if (!isValidVietnamesePhone(phoneNumber)) {
      throw new BadRequestException(VN_PHONE_ERROR_MESSAGE)
    }

    const resolvedCustomerId = customerId || cart.customerId || null
    let resolvedEmail = (dto.customerEmail || '').toLowerCase().trim()
    if (resolvedCustomerId) {
      const customerRecord = await this.prisma.customer.findUnique({
        where: { id: resolvedCustomerId },
        select: { email: true },
      })
      if (customerRecord?.email) {
        resolvedEmail = customerRecord.email.toLowerCase().trim()
      }
    }
    if (!resolvedEmail) {
      throw new BadRequestException('Không tìm thấy địa chỉ email cho đơn hàng')
    }

    // 4. Tính tổng tiền & sinh mã đơn hàng
    const totalVND = itemsToOrder.reduce(
      (sum, item) => sum + item.priceVND * item.quantity,
      0,
    )
    const orderNumber = `UOM-${Date.now().toString().slice(-6)}`

    // 5. Tạo Order & OrderItem
    const newOrder = await this.prisma.order.create({
      data: {
        orderNumber,
        customerId: resolvedCustomerId,
        customerEmail: resolvedEmail,
        customerName,
        phoneNumber,
        shippingAddress,
        note: dto.note?.trim() || null,
        totalVND,
        isDraft: false,
        status: 'pending',
        paymentMethod: 'bank_transfer',
        paymentStatus: 'unpaid',
        items: {
          create: itemsToOrder.map((ci) => ({
            productId: ci.productId,
            productTitle: ci.product?.nameVi || 'Sản phẩm gốm sứ thủ công',
            productSku: ci.product?.sku || null,
            productImage: Array.isArray(ci.product?.images)
              ? (ci.product?.images[0] as string)
              : null,
            quantity: ci.quantity,
            priceVND: ci.priceVND,
            sapoVariantId: null,
          })),
        },
      },
      include: {
        items: true,
      },
    })

    // 5. SOFT DELETE các sản phẩm đã được đặt
    for (const item of itemsToOrder) {
      await this.prisma.cartItem.update({
        where: { id: item.id },
        data: { deletedAt: new Date() },
      })
    }

    // Nếu toàn bộ item trong giỏ đã đặt thì soft-delete giỏ hàng, nếu còn item thì giữ giỏ hàng
    const remainingItems = cart.items.filter(
      (item) => !itemsToOrder.some((ordered) => ordered.id === item.id),
    )
    if (remainingItems.length === 0) {
      await this.prisma.cart.update({
        where: { id: cart.id },
        data: { deletedAt: new Date() },
      })
    }

    // 6. Chỉ đẩy đơn sang Sapo ngay lúc checkout nếu Admin bật cấu hình "Luôn gửi đơn chưa chuyển khoản sang Sapo"
    if (paymentSettings?.syncUnpaidOrdersToSapo) {
      await this.syncOrderToSapoIfNeeded(newOrder)
    } else {
      this.logger.log(
        `Đơn hàng #${orderNumber} chưa xác nhận chuyển khoản — tạm chưa gửi sang Sapo (theo cấu hình mặc định).`,
      )
    }

    const resultOrder = await this.getOrderByIdOrNumber(newOrder.id)
    this.mailService.sendOrderConfirmation(resultOrder as any).catch((err) => {
      this.logger.warn(`Lỗi gửi mail sau khi checkout đơn ${resultOrder.orderNumber}: ${err.message}`)
    })
    return { ...resultOrder, paymentAccessToken: createOrderAccessToken(resultOrder.id, accessSecret) }
  }

  /**
   * Đẩy đơn hàng sang Sapo nếu đơn chưa từng được đồng bộ (idempotent theo sapoOrderId).
   * Không throw lỗi ra ngoài để tránh làm gián đoạn trải nghiệm khách hàng khi Sapo gặp sự cố.
   */
  private async syncOrderToSapoIfNeeded(order: {
    id: string
    orderNumber: string
    sapoOrderId?: string | null
    customerEmail: string
    customerName: string
    phoneNumber: string
    shippingAddress: string
    note?: string | null
    items?: Array<{ productTitle: string; priceVND: number; quantity: number }>
  }) {
    if (order.sapoOrderId) {
      return
    }

    try {
      const items =
        order.items && order.items.length > 0
          ? order.items
          : await this.prisma.orderItem.findMany({
              where: { orderId: order.id, deletedAt: null },
            })

      const sapoPayload = {
        order: {
          email: order.customerEmail,
          financial_status: 'pending',
          fulfillment_status: null,
          inventory_behaviour: 'decrement_obeying_policy',
          send_receipt: false,
          send_webhooks: true,
          source_name: 'UOM Website',
          source: 'UOM Website',
          tags: 'UOM Website',
          note: order.note || `Đơn hàng từ UOM Website: ${order.orderNumber}`,
          line_items: items.map((item) => ({
            title: item.productTitle || 'Sản phẩm',
            price: item.priceVND,
            quantity: item.quantity,
          })),
          shipping_address: {
            first_name: order.customerName,
            phone: order.phoneNumber,
            address1: order.shippingAddress,
            city: 'Vietnam',
            country_name: 'Vietnam',
          },
        },
      }

      const sapoOrder = await this.sapoService.pushOrderToSapo(sapoPayload)

      if (sapoOrder && sapoOrder.id) {
        const cleanSapoNumber = String(sapoOrder.order_number || sapoOrder.name || '')
          .replace('#', '')
          .trim()
        const finalOrderNumber = cleanSapoNumber ? `UOM-${cleanSapoNumber}` : order.orderNumber

        await this.prisma.order.update({
          where: { id: order.id },
          data: {
            orderNumber: finalOrderNumber,
            sapoOrderId: String(sapoOrder.id),
            sapoOrderNumber: cleanSapoNumber,
            sapoFinancialStatus: sapoOrder.financial_status || 'pending',
          },
        })
        this.logger.log(
          `Đơn hàng web #${finalOrderNumber} đã liên kết thành công với Sapo Order ID #${sapoOrder.id} (#${cleanSapoNumber})`,
        )
      }
    } catch (sapoError: any) {
      this.logger.error(
        `Đơn hàng #${order.orderNumber} đẩy sang Sapo thất bại: ${sapoError.message}`,
      )
    }
  }

  /**
   * Lấy chi tiết đơn hàng theo ID hoặc OrderNumber để Tracking.
   * CƠ CHẾ DỰ PHÒNG (FALLBACK): Khi Webhook gặp vấn đề (mất mạng, server Sapo lag, chưa bắn tới),
   * hệ thống sẽ tự động gọi Sapo API để kéo tracking number và cập nhật DB.
   */
  async getOrderByIdOrNumber(identifier: string) {
    const cleanId = (identifier || '').trim()
    let order = await this.prisma.order.findFirst({
      where: {
        OR: [
          { id: cleanId },
          { orderNumber: cleanId },
          { orderNumber: cleanId.toUpperCase() },
        ],
        deletedAt: null,
      },
      include: {
        items: {
          where: { deletedAt: null },
        },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }

    // Nếu đơn có liên kết Sapo nhưng chưa có mã vận đơn (trackingNumber) và chưa hoàn tất / chưa hủy
    if (
      order.sapoOrderId &&
      !order.trackingNumber &&
      order.status !== 'cancelled' &&
      order.status !== 'delivered'
    ) {
      const throttleKey = `sapo:order:sync_throttle:${order.id}`
      const isThrottled = await this.redisService.exists(throttleKey)

      if (!isThrottled) {
        // Khóa throttle 30s để tránh spam Sapo khi khách F5 liên tục
        await this.redisService.setWithTtl(throttleKey, '1', 30)
        try {
          const syncedOrder = await this.syncOrderFulfillmentFromSapo(order.id)
          if (syncedOrder) {
            order = syncedOrder
          }
        } catch (syncErr: any) {
          this.logger.warn(
            `Fallback sync tracking thất bại cho đơn ${order.orderNumber}: ${syncErr.message}`,
          )
        }
      }
    }

    const secret = this.getOrderAccessSecret()
    return {
      ...order,
      paymentAccessToken: createOrderAccessToken(order.id, secret),
    }
  }

  /**
   * Chủ động đồng bộ trạng thái Fulfillment và Tracking Number từ Sapo.
   * Giải quyết triệt để trường hợp Webhook gặp sự cố không gửi được dữ liệu.
   */
  async syncOrderFulfillmentFromSapo(identifier: string) {
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id: identifier }, { orderNumber: identifier }],
        deletedAt: null,
      },
      include: {
        items: {
          where: { deletedAt: null },
        },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }

    if (order.paymentStatus !== 'paid') {
      throw new BadRequestException('Cần duyệt thanh toán trước khi tạo vận đơn')
    }

    if (!order.sapoOrderId) {
      this.logger.warn(
        `Đơn hàng #${order.orderNumber} chưa liên kết SapoOrderId, không thể đồng bộ từ Sapo`,
      )
      return order
    }

    try {
      // 1. Gọi trực tiếp GET /admin/orders/{id}.json để lấy toàn cảnh trạng thái đơn hàng từ Sapo
      const sapoOrder = await this.sapoService.getOrderDetail(order.sapoOrderId)

      if (!sapoOrder) {
        this.logger.warn(`Không tìm thấy đơn hàng Sapo ID #${order.sapoOrderId}`)
        return order
      }

      // 2. Kiểm tra nếu đơn hàng đã bị hủy trên Sapo:
      // Sapo biểu thị đơn hủy bằng status: 'closed' kèm cancel_reason (ví dụ: 'customer'),
      // hoặc status: 'cancelled', cancelled_at, hoặc refunds toàn bộ.
      const isCancelled = Boolean(
        sapoOrder.status === 'cancelled' ||
        sapoOrder.status === 'closed' ||
        sapoOrder.cancel_reason ||
        sapoOrder.cancelled_at ||
        sapoOrder.financial_status === 'voided' ||
        (Array.isArray(sapoOrder.refunds) && sapoOrder.refunds.length > 0 && Number(sapoOrder.current_total_price || 0) === 0),
      )

      if (isCancelled) {
        const cancelledOrder = await this.prisma.order.update({
          where: { id: order.id },
          data: {
            status: 'cancelled',
            sapoFinancialStatus: sapoOrder.financial_status === 'paid' ? 'refunded' : 'voided',
            updatedAt: new Date(),
          },
          include: {
            items: { where: { deletedAt: null } },
          },
        })
        this.logger.log(`Đã đồng bộ trạng thái HỦY từ Sapo cho đơn #${order.orderNumber}`)
        return cancelledOrder
      }

      // 3. Trích xuất thông tin giao vận (Fulfillments)
      let fulfillments = sapoOrder.fulfillments || []
      if (!fulfillments || fulfillments.length === 0) {
        fulfillments = await this.sapoService.getOrderFulfillments(order.sapoOrderId)
      }

      if (fulfillments && fulfillments.length > 0) {
        const latestFulfillment =
          fulfillments.find((f: any) => Boolean(f.tracking_number)) ||
          fulfillments[fulfillments.length - 1]

        const trackingNumber =
          latestFulfillment?.tracking_number ||
          (Array.isArray(latestFulfillment?.tracking_numbers)
            ? latestFulfillment.tracking_numbers[0]
            : null) ||
          order.trackingNumber

        const trackingCompany =
          latestFulfillment?.tracking_company ||
          latestFulfillment?.carrier ||
          order.trackingCompany

        const trackingUrl =
          latestFulfillment?.tracking_url ||
          (Array.isArray(latestFulfillment?.tracking_urls)
            ? latestFulfillment.tracking_urls[0]
            : null) ||
          (trackingNumber && trackingCompany?.toLowerCase().includes('viettel')
            ? `https://viettelpost.vn/tra-cuu-hanh-trinh?tracking=${trackingNumber}`
            : order.trackingUrl)

        const sapoFulfillmentStatus = latestFulfillment?.status || 'fulfilled'

        // Đơn hàng CHỈ thực sự chuyển sang 'shipped' (Đang vận chuyển) khi:
        // Đã có mã vận đơn (tracking_number) HOẶC đã có mốc bàn giao thực tế (handed_over_at).
        // Nếu mới chỉ tạo phiếu đóng gói nội bộ (FUN...) nhưng chưa bàn giao bưu cục thì trạng thái chính xác là 'processing' (Đang đóng gói).
        const isActuallyShipped = Boolean(
          trackingNumber ||
          latestFulfillment?.handed_over_at ||
          (latestFulfillment?.shipment_status && latestFulfillment?.shipment_status !== 'ready_to_pick')
        )

        const targetStatus =
          order.status === 'delivered'
            ? 'delivered'
            : sapoFulfillmentStatus === 'cancelled'
            ? 'cancelled'
            : isActuallyShipped
            ? 'shipped'
            : 'processing'

        const updatedOrder = await this.prisma.order.update({
          where: { id: order.id },
          data: {
            status: targetStatus,
            sapoFulfillmentStatus,
            sapoFinancialStatus: sapoOrder.financial_status || order.sapoFinancialStatus,
            trackingNumber: trackingNumber || null,
            trackingCompany: trackingCompany || null,
            trackingUrl: trackingUrl || null,
            updatedAt: new Date(),
          },
          include: {
            items: { where: { deletedAt: null } },
          },
        })

        this.logger.log(
          `Đã đồng bộ thành công tracking từ Sapo cho đơn #${order.orderNumber}: tracking=${trackingNumber}, status=${updatedOrder.status}`,
        )
        return updatedOrder
      }

      // 4. Nếu đơn chưa có fulfillments nhưng có cập nhật financial_status từ Sapo
      if (sapoOrder.financial_status && sapoOrder.financial_status !== order.sapoFinancialStatus) {
        const updatedFinancial = await this.prisma.order.update({
          where: { id: order.id },
          data: {
            sapoFinancialStatus: sapoOrder.financial_status,
            status:
              sapoOrder.financial_status === 'paid' && order.status === 'pending'
                ? 'processing'
                : order.status,
            updatedAt: new Date(),
          },
          include: {
            items: { where: { deletedAt: null } },
          },
        })
        return updatedFinancial
      }
    } catch (err: any) {
      this.logger.error(
        `Lỗi khi đồng bộ fulfillment từ Sapo cho đơn #${order.orderNumber}: ${err.message}`,
      )
    }

    return order
  }

  /**
   * Tạo Fulfillment trực tiếp trên Sapo:
   * POST /admin/orders/{id}/fulfillments.json
   * Dành cho trường hợp người bán hoặc hệ thống chủ động đẩy giao vận sang Sapo
   * và nhận về mã tracking number ngay lập tức.
   */
  async createFulfillment(identifier: string, dto: CreateFulfillmentDto) {
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id: identifier }, { orderNumber: identifier }],
        deletedAt: null,
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }

    if (!order.sapoOrderId) {
      throw new BadRequestException('Đơn hàng này chưa được đồng bộ hoặc chưa có Sapo Order ID')
    }

    const sapoFulfillment = await this.sapoService.createFulfillment(order.sapoOrderId, {
      tracking_number: dto.trackingNumber || `TRACK-${Date.now().toString().slice(-8)}`,
      tracking_company: dto.trackingCompany || 'Chuyển phát nhanh',
      tracking_url: dto.trackingUrl,
      send_notification_email: dto.sendNotificationEmail ?? true,
    })

    const trackingNumber =
      sapoFulfillment?.tracking_number ||
      (Array.isArray(sapoFulfillment?.tracking_numbers)
        ? sapoFulfillment.tracking_numbers[0]
        : null) ||
      dto.trackingNumber ||
      order.trackingNumber

    const trackingCompany =
      sapoFulfillment?.tracking_company ||
      sapoFulfillment?.carrier ||
      dto.trackingCompany ||
      order.trackingCompany

    const trackingUrl =
      sapoFulfillment?.tracking_url ||
      (Array.isArray(sapoFulfillment?.tracking_urls)
        ? sapoFulfillment.tracking_urls[0]
        : null) ||
      dto.trackingUrl ||
      order.trackingUrl

    const updatedOrder = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        status: 'shipped',
        sapoFulfillmentStatus: sapoFulfillment?.status || 'fulfilled',
        trackingNumber: trackingNumber || null,
        trackingCompany: trackingCompany || null,
        trackingUrl: trackingUrl || null,
        updatedAt: new Date(),
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    this.logger.log(
      `Đã tạo fulfillment thành công trên Sapo cho đơn #${order.orderNumber}, tracking: ${trackingNumber}`,
    )

    return updatedOrder
  }

  /**
   * Lấy danh sách đơn hàng của một Customer đã đăng nhập
   * Tự động đồng bộ trạng thái mới nhất từ Sapo (Hủy, Giao vận, Thanh toán) cho các đơn chưa hoàn thành
   */
  async getCustomerOrders(customerId: string) {
    const orders = await this.prisma.order.findMany({
      where: {
        customerId,
        deletedAt: null,
        isDraft: false,
      },
      include: {
        items: {
          where: { deletedAt: null },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    // Đồng bộ tức thì các đơn chưa kết thúc từ Sapo
    const syncedOrders = await Promise.all(
      orders.map(async (order) => {
        if (
          order.sapoOrderId &&
          order.status !== 'cancelled' &&
          order.status !== 'delivered'
        ) {
          try {
            const synced = await this.syncOrderFulfillmentFromSapo(order.id)
            return synced || order
          } catch {
            return order
          }
        }
        return order
      }),
    )

    const secret = this.getOrderAccessSecret()
    return syncedOrders.map((order) => ({
      ...order,
      paymentAccessToken: createOrderAccessToken(order.id, secret),
    }))
  }

  /**
   * Khách hàng tải lên ảnh biên nhận chuyển khoản (Proof of Payment)
   */
  async uploadPaymentProof(
    identifier: string,
    file: Express.Multer.File,
    accessToken?: string,
    reqOrUser?: any,
  ) {
    if (!file) {
      throw new BadRequestException('Vui lòng chọn hình ảnh biên nhận chuyển khoản')
    }

    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id: identifier }, { orderNumber: identifier }],
        deletedAt: null,
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }
    const user = reqOrUser?.id ? reqOrUser : this.extractUserFromRequest(reqOrUser)
    this.assertPaymentAccess(
      order.id,
      accessToken,
      order.customerId ?? undefined,
      user,
      order.customerEmail ?? undefined,
      order.orderNumber,
    )

    if (order.paymentMethod !== 'bank_transfer' || order.status === 'cancelled' || order.paymentStatus === 'paid') {
      throw new BadRequestException('Đơn hàng không thể nhận thêm biên nhận chuyển khoản')
    }

    // Upload ảnh lên R2 / local storage qua UploadService
    const uploadResult = await this.uploadService.uploadProductImage(file, 'payment-proofs')

    const updatedOrder = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        paymentProofUrl: uploadResult.url,
        paymentProofUploadedAt: new Date(),
        transferClaimedAt: order.transferClaimedAt || new Date(),
        paymentStatus: 'pending_approval',
        updatedAt: new Date(),
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    this.logger.log(
      `Khách hàng đã tải ảnh chuyển khoản cho đơn #${updatedOrder.orderNumber}: ${uploadResult.url}`,
    )

    // Đẩy đơn sang Sapo sau khi khách đã gửi biên nhận chuyển khoản (nếu chưa từng đẩy)
    await this.syncOrderToSapoIfNeeded(updatedOrder)

    // Gửi email xác nhận đã nhận biên lai chuyển khoản
    this.mailService.sendOrderConfirmation(updatedOrder as any).catch((err) => {
      this.logger.warn(`Lỗi gửi mail sau khi upload bill đơn ${updatedOrder.orderNumber}: ${err.message}`)
    })

    const secret = this.getOrderAccessSecret()
    return {
      ...updatedOrder,
      paymentAccessToken: createOrderAccessToken(updatedOrder.id, secret),
    }
  }

  async confirmTransfer(identifier: string, accessToken?: string, reqOrUser?: any) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: identifier }, { orderNumber: identifier }], deletedAt: null },
    })
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng')
    const user = reqOrUser?.id ? reqOrUser : this.extractUserFromRequest(reqOrUser)
    this.assertPaymentAccess(
      order.id,
      accessToken,
      order.customerId ?? undefined,
      user,
      order.customerEmail ?? undefined,
      order.orderNumber,
    )
    if (order.paymentMethod !== 'bank_transfer' || order.status === 'cancelled') {
      throw new BadRequestException('Đơn hàng không thể xác nhận chuyển khoản')
    }
    if (order.paymentStatus === 'paid') return order
    const updated = await this.prisma.order.update({
      where: { id: order.id },
      data: { transferClaimedAt: order.transferClaimedAt || new Date(), paymentStatus: 'pending_approval' },
      include: { items: { where: { deletedAt: null } } },
    })

    // Đẩy đơn sang Sapo ngay khi khách bấm "Xác nhận đã chuyển khoản"
    await this.syncOrderToSapoIfNeeded(updated)

    const refreshed =
      (await this.prisma.order.findUnique({
        where: { id: order.id },
        include: { items: { where: { deletedAt: null } } },
      })) || updated

    const secret = this.getOrderAccessSecret()
    return {
      ...refreshed,
      paymentAccessToken: createOrderAccessToken(refreshed.id, secret),
    }
  }

  /**
   * ADMIN: Lấy danh sách đơn hàng với phân trang, bộ lọc và tìm kiếm
   */
  async getAdminOrders(query: {
    page?: number
    limit?: number
    status?: string
    paymentStatus?: string
    search?: string
    startDate?: string
    endDate?: string
    hasProof?: string
    sortBy?: string
    sortOrder?: string
  }) {
    const page = Math.max(1, Number(query.page) || 1)
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 20))
    const skip = (page - 1) * limit

    const where: any = {
      deletedAt: null,
      isDraft: false,
    }

    if (query.status && query.status !== 'all') {
      where.status = query.status
    }

    if (query.paymentStatus && query.paymentStatus !== 'all') {
      where.paymentStatus = query.paymentStatus
    }

    if (query.hasProof === 'true') {
      where.paymentProofUrl = { not: null }
    } else if (query.hasProof === 'false') {
      where.paymentProofUrl = null
    }

    if (query.startDate) {
      const start = new Date(query.startDate)
      if (!isNaN(start.getTime())) {
        start.setHours(0, 0, 0, 0)
        where.createdAt = { ...(where.createdAt || {}), gte: start }
      }
    }

    if (query.endDate) {
      const end = new Date(query.endDate)
      if (!isNaN(end.getTime())) {
        end.setHours(23, 59, 59, 999)
        where.createdAt = { ...(where.createdAt || {}), lte: end }
      }
    }

    if (query.search && query.search.trim()) {
      const s = query.search.trim()
      where.OR = [
        { orderNumber: { contains: s } },
        { customerName: { contains: s } },
        { customerEmail: { contains: s } },
        { phoneNumber: { contains: s } },
        { sapoOrderNumber: { contains: s } },
      ]
    }

    const sortField = query.sortBy === 'totalVND' ? 'totalVND' : 'createdAt'
    const sortDirection = query.sortOrder === 'asc' ? 'asc' : 'desc'
    const orderBy = { [sortField]: sortDirection }

    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          items: { where: { deletedAt: null } },
        },
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.order.count({ where }),
    ])

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    }
  }

  /**
   * ADMIN: Cập nhật trạng thái đơn hàng (ví dụ: Chờ xác nhận -> Đang chuẩn bị / Đã xác nhận)
   * TỰ ĐỘNG GỬI EMAIL XÁC NHẬN CHO KHÁCH HÀNG KHI XÁC NHẬN ĐƠN
   */
  async updateOrderStatus(identifier: string, status: string, _userId?: string) {
    if (!['pending', 'processing', 'shipped', 'delivered', 'cancelled'].includes(status)) {
      throw new BadRequestException('Trạng thái đơn hàng không hợp lệ')
    }
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id: identifier }, { orderNumber: identifier }],
        deletedAt: null,
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }

    if (['processing', 'shipped', 'delivered'].includes(status) && order.paymentStatus !== 'paid') {
      throw new BadRequestException('Cần duyệt thanh toán trước khi xử lý đơn hàng')
    }

    const data: any = {
      status,
      updatedAt: new Date(),
    }

    // Nếu đơn được xác nhận (chuyển sang processing / confirmed)
    if (status === 'processing' && !order.confirmedAt) {
      data.confirmedAt = new Date()
    }

    const updatedOrder = await this.prisma.order.update({
      where: { id: order.id },
      data,
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    this.logger.log(`Admin (${_userId || 'system'}) đã cập nhật trạng thái đơn #${updatedOrder.orderNumber} sang: ${status}`)

    // Tự động gửi email xác nhận cho khách hàng lúc xác nhận đơn!
    if (status === 'processing') {
      this.mailService.sendOrderConfirmation(updatedOrder as any).then((res) => {
        if (res.success) {
          this.prisma.order
            .update({
              where: { id: order.id },
              data: { confirmationEmailSentAt: new Date() },
            })
            .catch(() => {})
        }
      }).catch((err) => {
        this.logger.error(`Lỗi gửi email xác nhận đơn #${updatedOrder.orderNumber}: ${err.message}`)
      })
    }

    return updatedOrder
  }

  /**
   * ADMIN: Xác nhận thanh toán (Chuyển khoản thành công)
   */
  async updatePaymentStatus(identifier: string, paymentStatus: string, _userId?: string) {
    if (!['unpaid', 'pending_approval', 'paid'].includes(paymentStatus)) {
      throw new BadRequestException('Trạng thái thanh toán không hợp lệ')
    }
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id: identifier }, { orderNumber: identifier }],
        deletedAt: null,
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }

    if (order.status === 'cancelled' && paymentStatus === 'paid') {
      throw new BadRequestException('Không thể duyệt thanh toán cho đơn hàng đã hủy')
    }
    if (['processing', 'shipped', 'delivered'].includes(order.status) && paymentStatus !== 'paid') {
      throw new BadRequestException('Không thể chuyển đơn đang xử lý hoặc đã giao về chưa thanh toán')
    }

    const data: any = {
      paymentStatus,
      updatedAt: new Date(),
    }

    if (paymentStatus === 'paid') {
      data.paymentConfirmedAt = new Date()
      // Nếu đơn đang pending thì tự động chuyển sang processing khi đã nhận tiền
      if (order.status === 'pending') {
        data.status = 'processing'
        data.confirmedAt = order.confirmedAt || new Date()
      }
    }

    const updatedOrder = await this.prisma.order.update({
      where: { id: order.id },
      data,
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    this.logger.log(
      `Admin cập nhật trạng thái thanh toán đơn #${updatedOrder.orderNumber} sang: ${paymentStatus}`,
    )

    // Nếu đã thanh toán, gửi email thông báo đã xác nhận thanh toán & đơn hàng
    if (paymentStatus === 'paid') {
      this.mailService.sendOrderConfirmation(updatedOrder as any).then((res) => {
        if (res.success) {
          this.prisma.order
            .update({
              where: { id: order.id },
              data: { confirmationEmailSentAt: new Date() },
            })
            .catch(() => {})
        }
      }).catch((err) => {
        this.logger.error(`Lỗi gửi email sau khi duyệt thanh toán đơn #${updatedOrder.orderNumber}: ${err.message}`)
      })
    }

    return updatedOrder
  }

  /**
   * ADMIN: Chủ động gửi lại email xác nhận đơn hàng
   */
  async sendOrderConfirmationEmail(identifier: string) {
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [{ id: identifier }, { orderNumber: identifier }],
        deletedAt: null,
      },
      include: {
        items: { where: { deletedAt: null } },
      },
    })

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng')
    }

    const result = await this.mailService.sendOrderConfirmation(order as any)
    if (result.success) {
      await this.prisma.order.update({
        where: { id: order.id },
        data: { confirmationEmailSentAt: new Date() },
      })
    }

    return {
      success: result.success,
      customerEmail: order.customerEmail,
      messageId: result.messageId,
      error: result.error,
    }
  }
}
