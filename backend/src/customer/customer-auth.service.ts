import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  NotFoundException,
  Logger,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import * as crypto from 'crypto'
import axios from 'axios'
import { AuthProvider } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { RedisService } from '../redis/redis.service'
import { CustomerRegisterDto } from './dto/customer-register.dto'
import { CustomerLoginDto } from './dto/customer-login.dto'

export interface SocialProfilePayload {
  provider: AuthProvider
  socialId: string
  email?: string | null
  fullName: string
  avatarUrl?: string | null
}

@Injectable()
export class CustomerAuthService {
  private readonly logger = new Logger(CustomerAuthService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: CustomerRegisterDto) {
    const existing = await this.prisma.customer.findFirst({
      where: {
        email: dto.email.toLowerCase().trim(),
        deletedAt: null,
      },
    })

    if (existing) {
      throw new BadRequestException('Email đã được đăng ký trên hệ thống')
    }

    const passwordHash = await bcrypt.hash(dto.password, 10)
    const initialPhone = dto.phone?.trim() || null
    const initialAddress = dto.address?.trim() || null
    const initialShippingAddresses =
      initialPhone || initialAddress
        ? [
            {
              id: 'primary',
              label: 'Mặc định',
              recipientName: dto.fullName.trim(),
              phone: initialPhone || '',
              address: initialAddress || '',
              isDefault: true,
            },
          ]
        : []

    const customer = await this.prisma.customer.create({
      data: {
        email: dto.email.toLowerCase().trim(),
        passwordHash,
        fullName: dto.fullName.trim(),
        phone: initialPhone,
        address: initialAddress,
        shippingAddresses: initialShippingAddresses,
        authProvider: AuthProvider.LOCAL,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        address: true,
        shippingAddresses: true,
        avatarUrl: true,
        authProvider: true,
        createdAt: true,
      },
    })

    return this.generateTokensAndSession({
      ...customer,
      shippingAddresses: this.normalizeShippingAddresses(customer),
    })
  }

  async login(dto: CustomerLoginDto) {
    const customer = await this.prisma.customer.findFirst({
      where: {
        email: dto.email.toLowerCase().trim(),
        deletedAt: null,
      },
    })

    if (!customer || !customer.isActive) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác')
    }

    if (!customer.passwordHash) {
      throw new UnauthorizedException(
        'Tài khoản này được đăng ký thông qua mạng xã hội (Facebook/Instagram). Vui lòng đăng nhập bằng nút mạng xã hội tương ứng.',
      )
    }

    const isMatch = await bcrypt.compare(dto.password, customer.passwordHash)
    if (!isMatch) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác')
    }

    return this.generateTokensAndSession({
      id: customer.id,
      email: customer.email,
      fullName: customer.fullName,
      phone: customer.phone,
      address: customer.address,
      shippingAddresses: this.normalizeShippingAddresses(customer),
      avatarUrl: customer.avatarUrl,
      authProvider: customer.authProvider,
    })
  }

  async getProfile(customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        address: true,
        shippingAddresses: true,
        avatarUrl: true,
        authProvider: true,
        createdAt: true,
      },
    })

    if (!customer) {
      throw new NotFoundException('Không tìm thấy thông tin khách hàng')
    }

    return {
      ...customer,
      shippingAddresses: this.normalizeShippingAddresses(customer),
    }
  }

  async logout(customerId: string) {
    const sessionKey = `customer_session:${customerId}`
    await this.redisService.del(sessionKey)
    return { success: true, message: 'Đăng xuất thành công' }
  }

  private normalizeShippingAddresses(customer: {
    fullName?: string | null
    phone?: string | null
    address?: string | null
    shippingAddresses?: unknown
  }) {
    const raw = customer.shippingAddresses
    if (Array.isArray(raw)) {
      const cleaned = raw
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, index) => ({
          id:
            typeof item.id === 'string' && item.id.trim()
              ? item.id.trim().slice(0, 80)
              : `addr_${index + 1}`,
          label:
            typeof item.label === 'string' && item.label.trim()
              ? item.label.trim().slice(0, 60)
              : '',
          recipientName:
            typeof item.recipientName === 'string' && item.recipientName.trim()
              ? item.recipientName.trim().slice(0, 120)
              : (customer.fullName || '').trim(),
          phone: typeof item.phone === 'string' ? item.phone.trim().slice(0, 30) : '',
          address: typeof item.address === 'string' ? item.address.trim().slice(0, 500) : '',
          isDefault: Boolean(item.isDefault),
        }))
        .filter((item) => item.phone || item.address)

      if (cleaned.length > 0) {
        const defaultIdx = cleaned.findIndex((item) => item.isDefault)
        const activeIdx = defaultIdx >= 0 ? defaultIdx : 0
        return cleaned.map((item, idx) => ({ ...item, isDefault: idx === activeIdx }))
      }
      return []
    }

    const legacyPhone = (customer.phone || '').trim()
    const legacyAddress = (customer.address || '').trim()
    if (legacyPhone || legacyAddress) {
      return [
        {
          id: 'primary',
          label: 'Mặc định',
          recipientName: (customer.fullName || '').trim(),
          phone: legacyPhone,
          address: legacyAddress,
          isDefault: true,
        },
      ]
    }
    return []
  }

  async updateProfile(
    customerId: string,
    dto: {
      fullName?: string
      phone?: string
      address?: string
      shippingAddresses?: Array<{
        id?: string
        label?: string
        recipientName: string
        phone: string
        address: string
        isDefault?: boolean
      }>
    },
  ) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
    })

    if (!customer) {
      throw new NotFoundException('Không tìm thấy thông tin khách hàng')
    }

    const nextFullName =
      dto.fullName !== undefined && dto.fullName.trim()
        ? dto.fullName.trim()
        : customer.fullName

    let nextShippingAddresses:
      | Array<{
          id: string
          label: string
          recipientName: string
          phone: string
          address: string
          isDefault: boolean
        }>
      | undefined
    let nextPhone: string | null | undefined =
      dto.phone !== undefined ? dto.phone.trim() || null : undefined
    let nextAddress: string | null | undefined =
      dto.address !== undefined ? dto.address.trim() || null : undefined

    if (dto.shippingAddresses !== undefined) {
      const seenIds = new Set<string>()
      const sanitized = dto.shippingAddresses.slice(0, 20).map((item, index) => {
        const baseId = (item.id || '').trim().slice(0, 80) || `addr_${Date.now()}_${index + 1}`
        let uniqueId = baseId
        let suffix = 1
        while (seenIds.has(uniqueId)) {
          uniqueId = `${baseId}_${suffix++}`
        }
        seenIds.add(uniqueId)

        const phone = (item.phone || '').trim().slice(0, 30)
        const address = (item.address || '').trim().slice(0, 500)
        const recipientName = ((item.recipientName || '').trim() || nextFullName).slice(0, 120)
        const label = (item.label || '').trim().slice(0, 60)

        if (!phone || !address) {
          throw new BadRequestException('Mỗi địa chỉ giao hàng cần có đầy đủ số điện thoại và địa chỉ')
        }

        return {
          id: uniqueId,
          label,
          recipientName,
          phone,
          address,
          isDefault: Boolean(item.isDefault),
        }
      })

      if (sanitized.length > 0) {
        const defaultIdx = sanitized.findIndex((item) => item.isDefault)
        const activeIdx = defaultIdx >= 0 ? defaultIdx : 0
        nextShippingAddresses = sanitized.map((item, idx) => ({
          ...item,
          isDefault: idx === activeIdx,
        }))
        const active = nextShippingAddresses[activeIdx]
        nextPhone = active.phone || null
        nextAddress = active.address || null
      } else {
        nextShippingAddresses = []
        nextPhone = null
        nextAddress = null
      }
    } else if (dto.phone !== undefined || dto.address !== undefined) {
      const currentList = this.normalizeShippingAddresses(customer)
      const resolvedPhone = nextPhone ?? customer.phone ?? ''
      const resolvedAddress = nextAddress ?? customer.address ?? ''
      if (resolvedPhone || resolvedAddress) {
        if (currentList.length === 0) {
          nextShippingAddresses = [
            {
              id: 'primary',
              label: 'Mặc định',
              recipientName: nextFullName,
              phone: resolvedPhone,
              address: resolvedAddress,
              isDefault: true,
            },
          ]
        } else {
          nextShippingAddresses = currentList.map((item) =>
            item.isDefault
              ? {
                  ...item,
                  recipientName: item.recipientName || nextFullName,
                  phone: resolvedPhone,
                  address: resolvedAddress,
                }
              : item,
          )
        }
      }
    }

    const updated = await this.prisma.customer.update({
      where: { id: customerId },
      data: {
        ...(dto.fullName !== undefined && dto.fullName.trim() && { fullName: nextFullName }),
        ...(nextPhone !== undefined && { phone: nextPhone }),
        ...(nextAddress !== undefined && { address: nextAddress }),
        ...(nextShippingAddresses !== undefined && { shippingAddresses: nextShippingAddresses }),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        address: true,
        shippingAddresses: true,
        avatarUrl: true,
        authProvider: true,
        createdAt: true,
      },
    })

    return {
      ...updated,
      shippingAddresses: this.normalizeShippingAddresses(updated),
    }
  }

  async changePassword(
    customerId: string,
    dto: { currentPassword?: string; newPassword: string },
  ) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
    })

    if (!customer) {
      throw new NotFoundException('Không tìm thấy thông tin khách hàng')
    }

    // Nếu tài khoản đã có mật khẩu thì bắt buộc phải nhập đúng mật khẩu hiện tại
    if (customer.passwordHash) {
      if (!dto.currentPassword) {
        throw new BadRequestException('Vui lòng nhập mật khẩu hiện tại của bạn')
      }
      const isMatch = await bcrypt.compare(dto.currentPassword, customer.passwordHash)
      if (!isMatch) {
        throw new BadRequestException('Mật khẩu hiện tại không chính xác')
      }
    }

    if (!dto.newPassword || dto.newPassword.length < 6) {
      throw new BadRequestException('Mật khẩu mới phải có tối thiểu 6 ký tự')
    }

    const newPasswordHash = await bcrypt.hash(dto.newPassword, 10)

    await this.prisma.customer.update({
      where: { id: customerId },
      data: {
        passwordHash: newPasswordHash,
      },
    })

    return { success: true, message: 'Đổi mật khẩu thành công' }
  }

  // ==============================================================================
  // FACEBOOK OAUTH 2.0
  // ==============================================================================
  async getFacebookAuthUrl(clientOrigin?: string): Promise<{ url: string; state: string }> {
    const appId = this.configService.get<string>('FACEBOOK_APP_ID')?.trim()
    const callbackUrl =
      this.configService.get<string>('FACEBOOK_CALLBACK_URL')?.trim() ||
      'http://localhost:3006/customer/auth/facebook/callback'

    if (!appId) {
      throw new BadRequestException('Hệ thống chưa cấu hình FACEBOOK_APP_ID')
    }

    const state = crypto.randomBytes(16).toString('hex')
    const stateKey = `oauth_state:${state}`
    const frontendUrl =
      clientOrigin || this.configService.get<string>('FRONTEND_URL') || 'http://localhost:3005'

    // Store state in Redis with 10 minutes TTL to prevent CSRF
    await this.redisService.setWithTtl(
      stateKey,
      JSON.stringify({ provider: 'facebook', frontendUrl }),
      600,
    )

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: callbackUrl,
      state,
      scope: 'email,public_profile',
      response_type: 'code',
    })

    const url = `https://www.facebook.com/v19.0/dialog/oauth?${params.toString()}`
    return { url, state }
  }

  async handleFacebookCallback(code: string, state?: string) {
    const appId = this.configService.get<string>('FACEBOOK_APP_ID')?.trim()
    const appSecret = this.configService.get<string>('FACEBOOK_APP_SECRET')?.trim()
    const callbackUrl =
      this.configService.get<string>('FACEBOOK_CALLBACK_URL')?.trim() ||
      'http://localhost:3006/customer/auth/facebook/callback'
    const defaultFrontendUrl =
      this.configService.get<string>('FRONTEND_URL') || 'http://localhost:3005'

    let targetFrontendUrl = defaultFrontendUrl

    if (state) {
      const stateKey = `oauth_state:${state}`
      const stateData = await this.redisService.get(stateKey)
      if (stateData) {
        try {
          const parsed = JSON.parse(stateData)
          if (parsed.frontendUrl) {
            targetFrontendUrl = parsed.frontendUrl
          }
        } catch {
          // ignore json parse error
        }
        await this.redisService.del(stateKey)
      }
    }

    if (!appId || !appSecret) {
      throw new BadRequestException('Hệ thống chưa cấu hình đầy đủ thông tin Facebook App')
    }

    // 1. Exchange authorization code for access_token
    let accessToken = ''
    try {
      const tokenRes = await axios.get('https://graph.facebook.com/v19.0/oauth/access_token', {
        params: {
          client_id: appId,
          client_secret: appSecret,
          redirect_uri: callbackUrl,
          code,
        },
        timeout: 10000,
      })
      accessToken = tokenRes.data?.access_token
    } catch (err: any) {
      this.logger.error('Lỗi khi lấy Facebook Access Token:', err?.response?.data || err?.message)
      throw new BadRequestException(
        err?.response?.data?.error?.message || 'Không thể xác thực với Facebook. Mã code không hợp lệ hoặc đã hết hạn.',
      )
    }

    // 2. Fetch user profile from Facebook Graph API
    let fbProfile: any = null
    try {
      const profileRes = await axios.get('https://graph.facebook.com/v19.0/me', {
        params: {
          fields: 'id,name,email,picture.width(400).height(400)',
          access_token: accessToken,
        },
        timeout: 10000,
      })
      fbProfile = profileRes.data
    } catch (err: any) {
      this.logger.error('Lỗi khi tải thông tin tài khoản Facebook:', err?.response?.data || err?.message)
      throw new BadRequestException('Không thể lấy thông tin tài khoản từ Facebook')
    }

    const socialId = String(fbProfile.id)
    const fullName = fbProfile.name || 'Người dùng Facebook'
    const email = fbProfile.email ? String(fbProfile.email).toLowerCase().trim() : null
    const avatarUrl = fbProfile.picture?.data?.url || null

    // 3. Process social login & merge account logic
    const authResult = await this.handleSocialLogin({
      provider: AuthProvider.FACEBOOK,
      socialId,
      email,
      fullName,
      avatarUrl,
    })

    return {
      ...authResult,
      frontendRedirectUrl: targetFrontendUrl,
    }
  }

  // ==============================================================================
  // INSTAGRAM OAUTH 2.0
  // ==============================================================================
  async getInstagramAuthUrl(clientOrigin?: string): Promise<{ url: string; state: string }> {
    const appId = this.configService.get<string>('INSTAGRAM_APP_ID')?.trim()
    const callbackUrl =
      this.configService.get<string>('INSTAGRAM_CALLBACK_URL')?.trim() ||
      'http://localhost:3006/customer/auth/instagram/callback'

    if (!appId) {
      throw new BadRequestException('Hệ thống chưa cấu hình INSTAGRAM_APP_ID')
    }

    const state = crypto.randomBytes(16).toString('hex')
    const stateKey = `oauth_state:${state}`
    const frontendUrl =
      clientOrigin || this.configService.get<string>('FRONTEND_URL') || 'http://localhost:3005'

    await this.redisService.setWithTtl(
      stateKey,
      JSON.stringify({ provider: 'instagram', frontendUrl }),
      600,
    )

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: callbackUrl,
      state,
      scope: 'user_profile,user_media',
      response_type: 'code',
    })

    const url = `https://api.instagram.com/oauth/authorize?${params.toString()}`
    return { url, state }
  }

  async handleInstagramCallback(code: string, state?: string) {
    const appId = this.configService.get<string>('INSTAGRAM_APP_ID')?.trim()
    const appSecret = this.configService.get<string>('INSTAGRAM_APP_SECRET')?.trim()
    const callbackUrl =
      this.configService.get<string>('INSTAGRAM_CALLBACK_URL')?.trim() ||
      'http://localhost:3006/customer/auth/instagram/callback'
    const defaultFrontendUrl =
      this.configService.get<string>('FRONTEND_URL') || 'http://localhost:3005'

    let targetFrontendUrl = defaultFrontendUrl

    if (state) {
      const stateKey = `oauth_state:${state}`
      const stateData = await this.redisService.get(stateKey)
      if (stateData) {
        try {
          const parsed = JSON.parse(stateData)
          if (parsed.frontendUrl) {
            targetFrontendUrl = parsed.frontendUrl
          }
        } catch {
          // ignore
        }
        await this.redisService.del(stateKey)
      }
    }

    if (!appId || !appSecret) {
      throw new BadRequestException('Hệ thống chưa cấu hình đầy đủ thông tin Instagram App')
    }

    // 1. Exchange authorization code for Instagram access token
    let accessToken = ''
    let userId = ''
    try {
      const formData = new URLSearchParams()
      formData.append('client_id', appId)
      formData.append('client_secret', appSecret)
      formData.append('grant_type', 'authorization_code')
      formData.append('redirect_uri', callbackUrl)
      formData.append('code', code)

      const tokenRes = await axios.post('https://api.instagram.com/oauth/access_token', formData, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 10000,
      })

      accessToken = tokenRes.data?.access_token
      userId = String(tokenRes.data?.user_id)
    } catch (err: any) {
      this.logger.error('Lỗi khi lấy Instagram Access Token:', err?.response?.data || err?.message)
      throw new BadRequestException(
        err?.response?.data?.error_message || 'Không thể xác thực với Instagram. Vui lòng thử lại.',
      )
    }

    // 2. Fetch profile from Instagram Basic Display / Graph API
    let igProfile: any = null
    try {
      const profileRes = await axios.get('https://graph.instagram.com/me', {
        params: {
          fields: 'id,username,account_type',
          access_token: accessToken,
        },
        timeout: 10000,
      })
      igProfile = profileRes.data
    } catch (err: any) {
      this.logger.warn('Lấy chi tiết profile Instagram thất bại, dùng user_id mặc định:', err?.message)
      igProfile = { id: userId, username: `instagram_user_${userId}` }
    }

    const socialId = String(igProfile?.id || userId)
    const username = igProfile?.username || `instagram_${socialId}`
    const fullName = username ? `@${username}` : 'Instagram User'

    // Instagram Basic Display API does not provide email.
    // Fallback to null or temporary email: ig_12345@uomarchive.com
    const fallbackEmail = `ig_${socialId}@uomarchive.com`

    // 3. Process social login & merge account logic
    const authResult = await this.handleSocialLogin({
      provider: AuthProvider.INSTAGRAM,
      socialId,
      email: fallbackEmail,
      fullName,
      avatarUrl: null,
    })

    return {
      ...authResult,
      frontendRedirectUrl: targetFrontendUrl,
    }
  }

  // ==============================================================================
  // ACCOUNT MERGE & SOCIAL LOGIN CORE LOGIC
  // ==============================================================================
  private async handleSocialLogin(payload: SocialProfilePayload) {
    const { provider, socialId, email, fullName, avatarUrl } = payload
    const isFacebook = provider === AuthProvider.FACEBOOK

    // 1. Kiểm tra xem tài khoản đã từng đăng nhập bằng mạng xã hội này chưa (theo socialId)
    let customer = await this.prisma.customer.findFirst({
      where: {
        ...(isFacebook ? { facebookId: socialId } : { instagramId: socialId }),
        deletedAt: null,
      },
    })

    if (customer) {
      // Đã có tài khoản liên kết -> Cập nhật avatar hoặc thông tin nếu cần
      if (avatarUrl && !customer.avatarUrl) {
        customer = await this.prisma.customer.update({
          where: { id: customer.id },
          data: { avatarUrl, updatedAt: new Date() },
        })
      }
      this.logger.log(`Khách hàng ${customer.fullName} (${customer.id}) đăng nhập thành công qua ${provider}`)
      return this.generateTokensAndSession(customer)
    }

    // 2. Nếu chưa có socialId: Kiểm tra xem hệ thống đã có tài khoản trùng Email chưa
    // KHÔNG MẤT DỮ LIỆU: Tự động liên kết (MERGE) tài khoản thay vì báo lỗi hoặc tạo mới đè lên
    if (email) {
      const existingCustomerWithEmail = await this.prisma.customer.findFirst({
        where: {
          email: email.toLowerCase().trim(),
          deletedAt: null,
        },
      })

      if (existingCustomerWithEmail) {
        this.logger.log(
          `Phát hiện tài khoản email trùng khớp (${email}) - Tự động liên kết (Merge) tài khoản ID: ${existingCustomerWithEmail.id} với ${provider} (ID: ${socialId})`,
        )

        customer = await this.prisma.customer.update({
          where: { id: existingCustomerWithEmail.id },
          data: {
            ...(isFacebook ? { facebookId: socialId } : { instagramId: socialId }),
            avatarUrl: existingCustomerWithEmail.avatarUrl || avatarUrl || null,
            updatedAt: new Date(),
          },
        })

        return this.generateTokensAndSession(customer)
      }
    }

    // 3. Người dùng hoàn toàn mới -> Tạo mới Customer
    this.logger.log(`Tạo tài khoản khách hàng mới qua ${provider} (Social ID: ${socialId})`)
    customer = await this.prisma.customer.create({
      data: {
        email: email ? email.toLowerCase().trim() : null,
        fullName: fullName.trim(),
        avatarUrl: avatarUrl || null,
        authProvider: provider,
        facebookId: isFacebook ? socialId : null,
        instagramId: !isFacebook ? socialId : null,
        passwordHash: null,
        isActive: true,
      },
    })

    return this.generateTokensAndSession(customer)
  }

  // ==============================================================================
  // TOKEN & REDIS SESSION CREATION
  // ==============================================================================
  private async generateTokensAndSession(customer: {
    id: string
    email: string | null
    fullName: string
    phone?: string | null
    address?: string | null
    shippingAddresses?: unknown
    avatarUrl?: string | null
    authProvider?: AuthProvider
  }) {
    const payload = {
      sub: customer.id,
      email: customer.email,
      type: 'CUSTOMER',
    }

    const accessSecret =
      this.configService.get<string>('JWT_ACCESS_SECRET') || 'customer-jwt-secret-dev'
    const refreshSecret =
      this.configService.get<string>('JWT_REFRESH_SECRET') || 'customer-refresh-secret-dev'

    const accessToken = this.jwtService.sign(payload, {
      secret: accessSecret,
      expiresIn: '15m',
    })

    const refreshToken = this.jwtService.sign(payload, {
      secret: refreshSecret,
      expiresIn: '7d',
    })

    // Store Session in Redis: TTL 7 days (604800 seconds)
    const sessionKey = `customer_session:${customer.id}`
    await this.redisService.setWithTtl(
      sessionKey,
      JSON.stringify({
        customerId: customer.id,
        email: customer.email,
        refreshToken,
        lastLoginAt: new Date().toISOString(),
      }),
      7 * 24 * 60 * 60,
    )

    return {
      accessToken,
      refreshToken,
      customer: {
        id: customer.id,
        email: customer.email,
        fullName: customer.fullName,
        phone: customer.phone,
        address: customer.address,
        shippingAddresses: this.normalizeShippingAddresses(customer),
        avatarUrl: customer.avatarUrl,
        authProvider: customer.authProvider,
      },
    }
  }
}
