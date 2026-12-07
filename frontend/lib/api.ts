import axios, { type AxiosInstance, type AxiosError } from 'axios'
import { triggerPublicRevalidation } from './revalidate'
import { pingProductSeo, pingSitewideSeo, pingStoriesSeo } from './seo-ping'
import { parseStories, STORIES_CONTENT_KEY } from './stories'
import { normalizePublicImageUrl } from './utils'
import type {
  Product,
  Category,
  CreateCategoryDto,
  UpdateCategoryDto,
  PaginatedResponse,
  ThemeSettings,
  SocialLinks,
  SiteContent,
  ExchangeRate,
  AllSettings,
  BrandingSettings,
  User,
  Banner,
  UpdateMyProfileDto,
} from './types'

export function getEffectiveApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname
    if (hostname.endsWith('uomarchive.com')) {
      return 'https://api.uomarchive.com'
    }
  }
  const envUrl = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_URL
  if (
    process.env.NODE_ENV === 'production' &&
    (!envUrl || envUrl.includes('localhost') || envUrl.includes('127.0.0.1'))
  ) {
    return 'https://api.uomarchive.com'
  }
  return envUrl || 'http://localhost:8888'
}

const API_BASE_URL = getEffectiveApiBaseUrl()

class ApiClient {
  private client: AxiosInstance
  private baseUrl: string

  constructor(baseURL: string) {
    this.baseUrl = baseURL
    this.client = axios.create({
      baseURL,
      headers: {
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true',
      },
      timeout: 30000,
    })

    this.client.interceptors.request.use(
      (config) => {
        const effectiveBase = getEffectiveApiBaseUrl()
        if (
          config.baseURL &&
          (config.baseURL.includes('localhost') || config.baseURL.includes('127.0.0.1')) &&
          effectiveBase.startsWith('https://')
        ) {
          config.baseURL = effectiveBase
        }
        if (config.url && (config.url.startsWith('http://localhost') || config.url.startsWith('http://127.0.0.1'))) {
          config.url = config.url.replace(/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/, effectiveBase)
        }

        if (typeof window !== 'undefined') {
          const getCookie = (name: string): string | null => {
            if (typeof document === 'undefined') return null
            const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'))
            return match ? decodeURIComponent(match[1]) : null
          }

          const rawAdminToken = localStorage.getItem('accessToken') || getCookie('accessToken')
          const rawCustomerToken = localStorage.getItem('customerAccessToken') || getCookie('customerAccessToken')

          if (rawAdminToken && !localStorage.getItem('accessToken')) {
            localStorage.setItem('accessToken', rawAdminToken)
          }

          const isAdminContext =
            Boolean(config.url?.includes('/admin')) ||
            (typeof window !== 'undefined' && window.location.pathname.includes('/admin'))

          let token: string | null = null
          if (isAdminContext) {
            token = rawAdminToken
          } else {
            const isCustomerRoute =
              Boolean(config.url?.startsWith('/cart')) ||
              (Boolean(config.url?.startsWith('/orders')) && !config.url?.startsWith('/orders/admin')) ||
              Boolean(config.url?.startsWith('/customer'))

            token = isCustomerRoute ? rawCustomerToken : (rawAdminToken || rawCustomerToken)
          }
          if (token) {
            config.headers.Authorization = `Bearer ${token}`
          }

          const locale = localStorage.getItem('locale') || 'vi'
          config.headers['Accept-Language'] = locale
        }
        return config
      },
      (error) => Promise.reject(error),
    )

    this.client.interceptors.response.use(
      (response) => response,
      async (error: AxiosError<any>) => {
        const originalRequest: any = error.config

        if (error.response?.status === 401 && !originalRequest._retry) {
          if (
            originalRequest.url?.includes("/auth/login") ||
            originalRequest.url?.includes("/customer/auth/login") ||
            originalRequest.url?.includes("/customer/auth/refresh")
          ) {
            return Promise.reject(error)
          }

          originalRequest._retry = true

          const isAdminEndpoint =
            Boolean(originalRequest.url?.includes("/admin")) ||
            Boolean(originalRequest.url?.includes("/banners")) ||
            Boolean(originalRequest.url?.includes("/users")) ||
            (typeof window !== "undefined" && window.location.pathname.includes("/admin"))

          if (isAdminEndpoint) {
            try {
              const refreshToken = localStorage.getItem("refreshToken")
              if (!refreshToken) {
                throw new Error("No refresh token")
              }

              const { data } = await axios.post(
                `${API_BASE_URL}/auth/refresh`,
                {},
                {
                  headers: { Authorization: `Bearer ${refreshToken}` },
                },
              )

              localStorage.setItem("accessToken", data.data.accessToken)
              localStorage.setItem("refreshToken", data.data.refreshToken)

              originalRequest.headers.Authorization = `Bearer ${data.data.accessToken}`
              return this.client(originalRequest)
            } catch (refreshError: any) {
              if (typeof window !== "undefined") {
                localStorage.removeItem("accessToken")
                localStorage.removeItem("refreshToken")
                document.cookie = "accessToken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT"
                const locale = localStorage.getItem("locale") || "vi"
                if (window.location.pathname.includes("/admin")) {
                  window.location.href = `/${locale}/admin/login`
                }
              }
              return Promise.reject(refreshError)
            }
          } else {
            try {
              const customerRefreshToken =
                typeof window !== "undefined" ? localStorage.getItem("customerRefreshToken") : null
              if (!customerRefreshToken) {
                throw new Error("No customer refresh token")
              }

              const effectiveBase = getEffectiveApiBaseUrl()
              const { data } = await axios.post(`${effectiveBase}/customer/auth/refresh`, {
                refreshToken: customerRefreshToken,
              })
              const refreshed = data?.data !== undefined ? data.data : data
              if (!refreshed?.accessToken) {
                throw new Error("Invalid refresh response")
              }

              if (typeof window !== "undefined") {
                localStorage.setItem("customerAccessToken", refreshed.accessToken)
                if (refreshed.refreshToken) {
                  localStorage.setItem("customerRefreshToken", refreshed.refreshToken)
                }
                import("@/lib/customer-store")
                  .then(({ useCustomerStore }) => {
                    const state = useCustomerStore.getState()
                    if (refreshed.customer) {
                      state.setCustomerAuth({
                        customer: refreshed.customer,
                        accessToken: refreshed.accessToken,
                        refreshToken: refreshed.refreshToken || customerRefreshToken,
                      })
                    }
                  })
                  .catch(() => {})
              }

              originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`
              return this.client(originalRequest)
            } catch (refreshError: any) {
              if (typeof window !== "undefined") {
                localStorage.removeItem("customerAccessToken")
                localStorage.removeItem("customerRefreshToken")
                document.cookie = "customerAccessToken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT"
                import("@/lib/customer-store")
                  .then(({ useCustomerStore }) => {
                    const state = useCustomerStore.getState()
                    const wasAuthenticated = state.isAuthenticated
                    state.logout()
                    if (wasAuthenticated && !state.isAuthModalOpen) {
                      state.openAuthModal("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại để tiếp tục")
                    }
                  })
                  .catch(() => {})
              }
              return Promise.reject(refreshError)
            }
          }
        }

        if (error.response?.status === 404) {
        }

        return Promise.reject(error)
      },
    )
  }

  private getToken(): string | null {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('accessToken')
    }
    return null
  }

  private async request<T>(
    url: string,
    options?: {
      method?: string
      body?: string
      headers?: Record<string, string>
    },
  ): Promise<T> {
    const method = options?.method || 'GET'
    const config: any = {
      method,
      url,
      headers: options?.headers || {},
    }

    if (options?.body) {
      config.data = JSON.parse(options.body)
    }

    const response = await this.client.request(config)

    return response.data?.data !== undefined ? response.data.data : response.data
  }

  async getProducts(params?: {
    page?: number
    limit?: number
    search?: string
  }): Promise<PaginatedResponse<Product>> {
    const searchParams = new URLSearchParams()
    if (params?.page) searchParams.set('page', params.page.toString())
    if (params?.limit) searchParams.set('limit', params.limit.toString())
    if (params?.search) searchParams.set('search', params.search)

    const query = searchParams.toString()
    return this.request<PaginatedResponse<Product>>(`/products${query ? `?${query}` : ''}`)
  }

  async getProductBySlug(slug: string): Promise<Product> {
    return this.request<Product>(`/products/${slug}`)
  }

  async getTheme(): Promise<ThemeSettings> {
    return this.request<ThemeSettings>('/settings/theme')
  }

  async getSiteContent(): Promise<SiteContent> {
    return this.request<SiteContent>('/settings/site-content')
  }

  async getSocialLinks(): Promise<SocialLinks> {
    return this.request<SocialLinks>('/settings/social-links')
  }

  async getExchangeRate(): Promise<ExchangeRate> {
    return this.request<ExchangeRate>('/settings/exchange-rate')
  }

  async getAllSettings(): Promise<AllSettings> {
    return this.request<AllSettings>('/settings')
  }

  async login(
    email: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string; user: User }> {
    const response = await this.request<{ accessToken: string; refreshToken: string; user: User }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
    )

    if (typeof window !== 'undefined') {
      localStorage.setItem('accessToken', response.accessToken)
      localStorage.setItem('refreshToken', response.refreshToken)
    }

    return response
  }

  async logout(): Promise<void> {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('accessToken')
      localStorage.removeItem('refreshToken')
    }
  }

  async getMe(): Promise<User> {
    return this.request<User>('/auth/profile')
  }

  async updateMyProfile(data: UpdateMyProfileDto): Promise<User> {
    return this.request<User>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
  }

  async getBanners(activeOnly = true): Promise<Banner[]> {
    return this.request<Banner[]>('/banners', {
      headers: {
        'ngrok-skip-browser-warning': 'true',
      },
      method: 'GET',
    }).then((data) => {
      if (activeOnly) return data.filter((b: Banner) => b.isActive)
      return data
    })
  }

  async getBannerById(id: string): Promise<Banner> {
    return this.request<Banner>(`/banners/${id}`)
  }

  async createBanner(data: any): Promise<Banner> {
    const banner = await this.request<Banner>('/banners', {
      method: 'POST',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/'])
    return banner
  }

  async updateBanner(id: string, data: any): Promise<Banner> {
    const banner = await this.request<Banner>(`/banners/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/'])
    return banner
  }

  async deleteBanner(id: string): Promise<void> {
    const result = await this.request<void>(`/banners/${id}`, {
      method: 'DELETE',
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/'])
    return result
  }

  async getAdminProducts(params?: {
    page?: number
    limit?: number
    search?: string
    isActive?: boolean
    includeDeleted?: boolean
  }): Promise<PaginatedResponse<Product>> {
    const searchParams = new URLSearchParams()
    if (params?.page) searchParams.set('page', params.page.toString())
    if (params?.limit) searchParams.set('limit', params.limit.toString())
    if (params?.search) searchParams.set('search', params.search)
    if (params?.isActive !== undefined) searchParams.set('isActive', params.isActive.toString())
    if (params?.includeDeleted !== undefined)
      searchParams.set('includeDeleted', params.includeDeleted.toString())

    const query = searchParams.toString()
    return this.request<PaginatedResponse<Product>>(
      `/products/admin/list${query ? `?${query}` : ''}`,
    )
  }

  async getAdminProductStats(): Promise<{
    totalProducts: number
    activeProducts: number
    featuredProducts: number
  }> {
    return this.request<{
      totalProducts: number
      activeProducts: number
      featuredProducts: number
    }>('/products/admin/stats')
  }

  async getProductById(id: string): Promise<Product> {
    return this.request<Product>(`/products/admin/id/${id}`)
  }

  async createProduct(data: Partial<Product>): Promise<Product> {
    const product = await this.request<Product>('/products', {
      method: 'POST',
      body: JSON.stringify(data),
    })
    if (product?.slug) {
      void pingProductSeo(product.slug)
      void triggerPublicRevalidation(['/', '/shop', `/shop/${product.slug}`])
    } else {
      void pingSitewideSeo()
      void triggerPublicRevalidation(['/', '/shop'])
    }
    return product
  }

  async updateProduct(id: string, data: Partial<Product>): Promise<Product> {
    const product = await this.request<Product>(`/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    if (product?.slug) {
      void pingProductSeo(product.slug)
      void triggerPublicRevalidation(['/', '/shop', `/shop/${product.slug}`])
    } else {
      void pingSitewideSeo()
      void triggerPublicRevalidation(['/', '/shop'])
    }
    return product
  }

  async deleteProduct(id: string): Promise<{ message: string }> {
    const result = await this.request<{ message: string }>(`/products/${id}`, {
      method: 'DELETE',
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/', '/shop'])
    return result
  }

  async restoreProduct(id: string): Promise<Product> {
    const product = await this.request<Product>(`/products/${id}/restore`, {
      method: 'POST',
    })
    if (product?.slug) {
      void pingProductSeo(product.slug)
      void triggerPublicRevalidation(['/', '/shop', `/shop/${product.slug}`])
    } else {
      void pingSitewideSeo()
      void triggerPublicRevalidation(['/', '/shop'])
    }
    return product
  }

  async duplicateProduct(id: string): Promise<Product> {
    const product = await this.request<Product>(`/products/${id}/duplicate`, {
      method: 'POST',
    })
    if (product?.slug) {
      void pingProductSeo(product.slug)
      void triggerPublicRevalidation(['/', '/shop', `/shop/${product.slug}`])
    } else {
      void pingSitewideSeo()
      void triggerPublicRevalidation(['/', '/shop'])
    }
    return product
  }

  async hardDeleteProduct(id: string): Promise<{ message: string }> {
    const result = await this.request<{ message: string }>(`/products/${id}/permanent`, {
      method: 'DELETE',
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/', '/shop'])
    return result
  }

  async updateTheme(data: Partial<ThemeSettings>): Promise<ThemeSettings> {
    const theme = await this.request<ThemeSettings>('/settings/theme', {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/', '/shop', '/journal', '/about'])
    return theme
  }

  async updateSocialLinks(data: Partial<SocialLinks>): Promise<SocialLinks> {
    const socialLinks = await this.request<SocialLinks>('/settings/social-links', {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/', '/shop', '/journal', '/about'])
    return socialLinks
  }

  async updateSiteContent(data: SiteContent): Promise<{ success: boolean }> {
    const result = await this.request<{ success: boolean }>('/settings/site-content', {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    if (typeof data[STORIES_CONTENT_KEY] === 'string') {
      void pingStoriesSeo(parseStories(data[STORIES_CONTENT_KEY]))
      void triggerPublicRevalidation(['/', '/journal', '/about'])
    } else {
      void pingSitewideSeo()
      void triggerPublicRevalidation(['/', '/shop', '/journal', '/about'])
    }
    return result
  }

  async updateExchangeRate(rate: number): Promise<ExchangeRate> {
    const exchangeRate = await this.request<ExchangeRate>('/settings/exchange-rate', {
      method: 'PUT',
      body: JSON.stringify({ rate }),
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/', '/shop'])
    return exchangeRate
  }

  async recalculateUsdPrices(): Promise<ExchangeRate> {
    return this.request<ExchangeRate>('/settings/exchange-rate/recalculate', {
      method: 'PUT',
    })
  }

  async getBranding(): Promise<BrandingSettings> {
    return this.request<BrandingSettings>('/settings/branding')
  }

  async updateBranding(data: Partial<BrandingSettings>): Promise<BrandingSettings> {
    const branding = await this.request<BrandingSettings>('/settings/branding', {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    void triggerPublicRevalidation(['/', '/shop', '/journal', '/about'])
    return branding
  }

  async getUsers(params?: {
    page?: number
    limit?: number
    search?: string
    role?: string
    includeDeleted?: boolean
  }): Promise<PaginatedResponse<User>> {
    const searchParams = new URLSearchParams()
    if (params?.page) searchParams.set('page', params.page.toString())
    if (params?.limit) searchParams.set('limit', params.limit.toString())
    if (params?.search) searchParams.set('search', params.search)
    if (params?.role) searchParams.set('role', params.role)
    if (params?.includeDeleted !== undefined)
      searchParams.set('includeDeleted', params.includeDeleted.toString())

    const query = searchParams.toString()
    return this.request<PaginatedResponse<User>>(`/users${query ? `?${query}` : ''}`)
  }

  async createUser(data: {
    email: string
    password: string
    fullName: string
    role: 'ADMIN' | 'MANAGER'
  }): Promise<User> {
    return this.request<User>('/users', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  }

  async updateUser(id: string, data: Partial<User & { password?: string }>): Promise<User> {
    return this.request<User>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    })
  }

  async deleteUser(id: string): Promise<{ message: string }> {
    return this.request<{ message: string }>(`/users/${id}`, {
      method: 'DELETE',
    })
  }

  async restoreUser(id: string): Promise<User> {
    return this.request<User>(`/users/${id}/restore`, {
      method: 'POST',
    })
  }

  async uploadImage(
    file: File,
    folder: string = 'products',
  ): Promise<{ url: string; publicId?: string }> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('folder', folder)

    const token = this.getToken()
    const headers: HeadersInit = {}

    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }

    const response = await fetch(`${this.baseUrl}/upload/product-image`, {
      method: 'POST',
      headers,
      body: formData,
    })

    if (!response.ok) {
      throw new Error('Upload failed')
    }

    const result = await response.json()
    const upload = result.data || result
    return {
      ...upload,
      url: upload.url ? normalizePublicImageUrl(upload.url) : upload.url,
    }
  }

  async getCategories(params?: {
    includeDeleted?: boolean
    includeInactive?: boolean
  }): Promise<Category[]> {
    const searchParams = new URLSearchParams()
    if (params?.includeDeleted !== undefined)
      searchParams.set('includeDeleted', params.includeDeleted.toString())
    if (params?.includeInactive !== undefined)
      searchParams.set('includeInactive', params.includeInactive.toString())

    const query = searchParams.toString()
    return this.request<Category[]>(`/categories${query ? `?${query}` : ''}`)
  }

  async getCategoryById(id: string): Promise<Category> {
    return this.request<Category>(`/categories/${id}`)
  }

  async getCategoryBySlug(slug: string): Promise<Category> {
    return this.request<Category>(`/categories/slug/${slug}`)
  }

  async createCategory(data: CreateCategoryDto): Promise<Category> {
    const category = await this.request<Category>('/categories', {
      method: 'POST',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    return category
  }

  async updateCategory(id: string, data: UpdateCategoryDto): Promise<Category> {
    const category = await this.request<Category>(`/categories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
    void pingSitewideSeo()
    return category
  }

  async deleteCategory(id: string): Promise<{ message: string }> {
    const result = await this.request<{ message: string }>(`/categories/${id}`, {
      method: 'DELETE',
    })
    void pingSitewideSeo()
    return result
  }

  async restoreCategory(id: string): Promise<Category> {
    const category = await this.request<Category>(`/categories/${id}/restore`, {
      method: 'POST',
    })
    void pingSitewideSeo()
    return category
  }

  async permanentDeleteCategory(id: string): Promise<{ message: string }> {
    const result = await this.request<{ message: string }>(`/categories/${id}/permanent`, {
      method: 'DELETE',
    })
    void pingSitewideSeo()
    return result
  }

  // ==================== SAPO SYNC ====================
  async getSapoPreview(page = 1): Promise<{ items: any[]; page: number; hasMore: boolean }> {
    const res = await this.client.get(`/admin/sapo-sync/preview`, { params: { page } })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async syncSapoProducts(productIds: (string | number)[]): Promise<any[]> {
    const res = await this.client.post(`/admin/sapo-sync/sync`, { productIds })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  // ==================== CART & ORDER ====================
  async getCart(sessionId?: string, customerId?: string): Promise<any> {
    const res = await this.client.get(`/cart`, { params: { sessionId, customerId } })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async addToCart(productId: string, quantity = 1, sessionId?: string, customerId?: string): Promise<any> {
    const res = await this.client.post(`/cart/add`, { productId, quantity, sessionId }, { params: { customerId } })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async updateCartItem(cartItemId: string, quantity: number): Promise<any> {
    const res = await this.client.put(`/cart/item/${cartItemId}`, { quantity })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async removeCartItem(cartItemId: string): Promise<any> {
    const res = await this.client.delete(`/cart/item/${cartItemId}`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async checkoutOrder(data: {
    cartId: string
    itemIds?: string[]
    customerEmail?: string
    customerName: string
    phoneNumber: string
    shippingAddress: string
    note?: string
  }): Promise<any> {
    const res = await this.client.post(`/orders/checkout`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async getOrderTracking(idOrNumber: string, accessToken?: string): Promise<any> {
    const res = await this.client.get(`/orders/${idOrNumber}`, {
      params: accessToken ? { access: accessToken } : undefined,
      headers: accessToken ? { 'x-order-payment-token': accessToken } : {},
    })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async syncOrderTracking(idOrNumber: string, accessToken?: string): Promise<any> {
    const res = await this.client.post(`/orders/${idOrNumber}/sync-tracking`, null, {
      params: accessToken ? { access: accessToken } : undefined,
      headers: accessToken ? { 'x-order-payment-token': accessToken } : {},
    })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async fulfillOrder(
    idOrNumber: string,
    data: {
      trackingNumber?: string
      trackingCompany?: string
      trackingUrl?: string
      sendNotificationEmail?: boolean
    },
  ): Promise<any> {
    const res = await this.client.post(`/orders/${idOrNumber}/fulfill`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async getMyOrders(): Promise<any[]> {
    const res = await this.client.get(`/orders/my-orders`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  // ==================== CUSTOMER AUTH ====================
  async customerRegister(data: {
    email: string
    password: string
    fullName: string
    phone?: string
    address?: string
  }): Promise<any> {
    const res = await this.client.post(`/customer/auth/register`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerLogin(data: { email: string; password: string }): Promise<any> {
    const res = await this.client.post(`/customer/auth/login`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerLogout(): Promise<any> {
    const res = await this.client.post(`/customer/auth/logout`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerUpdateProfile(data: {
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
  }): Promise<any> {
    const res = await this.client.put('/customer/auth/profile', data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerChangePassword(data: {
    currentPassword?: string
    newPassword: string
  }): Promise<any> {
    const res = await this.client.put('/customer/auth/change-password', data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerGetMe(): Promise<any> {
    const res = await this.client.get(`/customer/auth/me`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerGetShippingAddresses(): Promise<any[]> {
    const res = await this.client.get('/customer/auth/shipping-addresses')
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerCreateShippingAddress(data: {
    label?: string
    recipientName: string
    phone: string
    address: string
    isDefault?: boolean
  }): Promise<{ address: any; shippingAddresses: any[] }> {
    const res = await this.client.post('/customer/auth/shipping-addresses', data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerUpdateShippingAddress(
    id: string,
    data: {
      label?: string
      recipientName: string
      phone: string
      address: string
      isDefault?: boolean
    },
  ): Promise<{ address: any; shippingAddresses: any[] }> {
    const res = await this.client.put(`/customer/auth/shipping-addresses/${id}`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerSetDefaultShippingAddress(id: string): Promise<{ shippingAddresses: any[] }> {
    const res = await this.client.put(`/customer/auth/shipping-addresses/${id}/default`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async customerDeleteShippingAddress(id: string): Promise<{ shippingAddresses: any[] }> {
    const res = await this.client.delete(`/customer/auth/shipping-addresses/${id}`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  // ==================== PAYMENT SETTINGS & ORDER PROOF ====================
  async getPaymentSettings(): Promise<{
    id: string
    qrCodeUrl: string | null
    bankName: string
    bankId?: string | null
    accountNumber: string
    accountHolder: string
    transferInstruction: string
    transferTemplates?: { id: string; name: string; content: string }[]
    activeTemplateId?: string | null
    syncUnpaidOrdersToSapo?: boolean
    note?: string | null
  }> {
    const res = await this.client.get(`/settings/payment`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async updatePaymentSettings(data: {
    qrCodeUrl?: string
    bankName?: string
    bankId?: string
    accountNumber?: string
    accountHolder?: string
    transferInstruction?: string
    transferTemplates?: { id: string; name: string; content: string }[]
    activeTemplateId?: string | null
    syncUnpaidOrdersToSapo?: boolean
    note?: string
  }): Promise<any> {
    const res = await this.client.put(`/settings/payment`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async uploadPaymentProof(idOrNumber: string, file: File, accessToken: string): Promise<any> {
    const formData = new FormData()
    formData.append('file', file)
    const res = await this.client.post(`/orders/${idOrNumber}/payment-proof`, formData, {
      params: accessToken ? { access: accessToken } : undefined,
      headers: {
        'Content-Type': 'multipart/form-data',
        'x-order-payment-token': accessToken,
      },
    })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async confirmOrderTransfer(idOrNumber: string, accessToken: string): Promise<any> {
    const res = await this.client.post(`/orders/${idOrNumber}/confirm-transfer`, null, {
      params: accessToken ? { access: accessToken } : undefined,
      headers: { 'x-order-payment-token': accessToken },
    })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  // ==================== ADMIN ORDERS ====================
  async getAdminOrders(params?: {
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
  }): Promise<{
    items: any[]
    total: number
    page: number
    limit: number
    totalPages: number
  }> {
    const res = await this.client.get(`/orders/admin/list`, { params })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async getAdminOrder(idOrNumber: string): Promise<any> {
    const res = await this.client.get(`/orders/admin/${idOrNumber}`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async updateOrderStatus(idOrNumber: string, status: string): Promise<any> {
    const res = await this.client.put(`/orders/admin/${idOrNumber}/status`, { status })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async updateOrderPaymentStatus(idOrNumber: string, paymentStatus: string): Promise<any> {
    const res = await this.client.put(`/orders/admin/${idOrNumber}/payment-status`, { paymentStatus })
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async sendOrderConfirmationEmail(idOrNumber: string): Promise<{
    success: boolean
    customerEmail: string
    messageId?: string
    error?: string
  }> {
    const res = await this.client.post(`/orders/admin/${idOrNumber}/send-confirmation-email`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  // ==================== TRUST BADGES ====================
  async getTrustBadges(): Promise<{
    enabled: boolean
    items: Array<{
      id: string
      icon: string
      titleVi: string
      titleEn: string
      descriptionVi?: string
      descriptionEn?: string
      isVisible: boolean
      order: number
    }>
  }> {
    const res = await this.client.get('/settings/trust-badges')
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async createTrustBadge(data: {
    icon: string
    titleVi: string
    titleEn: string
    descriptionVi?: string
    descriptionEn?: string
    isVisible?: boolean
    order?: number
  }) {
    const res = await this.client.post('/settings/trust-badges', data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async updateTrustBadge(
    id: string,
    data: {
      icon?: string
      titleVi?: string
      titleEn?: string
      descriptionVi?: string
      descriptionEn?: string
      isVisible?: boolean
      order?: number
    },
  ) {
    const res = await this.client.put(`/settings/trust-badges/${id}`, data)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async deleteTrustBadge(id: string) {
    const res = await this.client.delete(`/settings/trust-badges/${id}`)
    return res.data?.data !== undefined ? res.data.data : res.data
  }

  async toggleTrustBadgesGlobal(enabled: boolean) {
    const res = await this.client.put('/settings/trust-badges/toggle-global', { enabled })
    return res.data?.data !== undefined ? res.data.data : res.data
  }
}

export const api = new ApiClient(API_BASE_URL)
