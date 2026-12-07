import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface CustomerShippingAddress {
  id: string
  label?: string
  recipientName: string
  phone: string
  address: string
  isDefault: boolean
}

export interface CustomerUser {
  id: string
  email: string | null
  fullName: string
  phone?: string | null
  address?: string | null
  shippingAddresses?: CustomerShippingAddress[]
  avatarUrl?: string | null
  authProvider?: string | null
}

export function getCustomerShippingAddresses(customer: CustomerUser | null | undefined): CustomerShippingAddress[] {
  if (!customer) return []
  if (Array.isArray(customer.shippingAddresses)) {
    const valid = customer.shippingAddresses.filter(
      (item) => Boolean(item?.phone?.trim() && item?.address?.trim()),
    )
    if (valid.length === 0) return []
    const defaultIdx = valid.findIndex((item) => item.isDefault)
    const activeIdx = defaultIdx >= 0 ? defaultIdx : 0
    return valid.map((item, idx) => ({
      ...item,
      isDefault: idx === activeIdx,
    }))
  }
  const phone = (customer.phone || '').trim()
  const address = (customer.address || '').trim()
  if (phone && address) {
    return [
      {
        id: 'primary',
        label: 'Mặc định',
        recipientName: customer.fullName || '',
        phone,
        address,
        isDefault: true,
      },
    ]
  }
  return []
}

interface CustomerAuthState {
  customer: CustomerUser | null
  accessToken: string | null
  refreshToken: string | null
  isAuthenticated: boolean
  isAuthModalOpen: boolean
  authModalMessage?: string
  postLoginAction?: (() => void) | null
  cartCount: number
  cachedCart: any | null

  setCustomerAuth: (data: { customer: CustomerUser; accessToken: string; refreshToken?: string }) => void
  updateCustomer: (patch: Partial<CustomerUser>) => void
  logout: () => void
  openAuthModal: (message?: string, postAction?: () => void) => void
  closeAuthModal: () => void
  setCartCount: (count: number) => void
  setCachedCart: (cart: any) => void
  fetchCartCount: () => Promise<void>
}

export const useCustomerStore = create<CustomerAuthState>()(
  persist(
    (set, get) => ({
      customer: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
      isAuthModalOpen: false,
      authModalMessage: undefined,
      postLoginAction: null,
      cartCount: 0,
      cachedCart: null,

      setCustomerAuth: ({ customer, accessToken, refreshToken }) => {
        if (typeof window !== 'undefined') {
          localStorage.setItem('customerAccessToken', accessToken)
          if (refreshToken) {
            localStorage.setItem('customerRefreshToken', refreshToken)
          }
        }
        set({
          customer,
          accessToken,
          refreshToken: refreshToken || null,
          isAuthenticated: true,
          isAuthModalOpen: false,
        })
        get().fetchCartCount()
      },

      updateCustomer: (patch) => {
        const current = get().customer
        if (!current) return
        set({ customer: { ...current, ...patch } })
      },

      logout: () => {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('customerAccessToken')
          localStorage.removeItem('customerRefreshToken')
        }
        set({
          customer: null,
          accessToken: null,
          refreshToken: null,
          isAuthenticated: false,
          cartCount: 0,
          cachedCart: null,
        })
      },

      openAuthModal: (message, postAction) => {
        set({
          isAuthModalOpen: true,
          authModalMessage: message || 'Vui lòng đăng nhập để tiếp tục',
          postLoginAction: postAction || null,
        })
      },

      closeAuthModal: () => {
        set({
          isAuthModalOpen: false,
          authModalMessage: undefined,
          postLoginAction: null,
        })
      },

      setCartCount: (count: number) => {
        set({ cartCount: Math.max(0, count) })
      },

      setCachedCart: (cart: any) => {
        const productTypesCount = (cart?.items || []).length
        set({ cachedCart: cart, cartCount: productTypesCount })
      },

      fetchCartCount: async () => {
        if (!get().isAuthenticated) {
          set({ cartCount: 0, cachedCart: null })
          return
        }
        try {
          const { api } = await import('@/lib/api')
          const cart = await api.getCart()
          const productTypesCount = (cart?.items || []).length
          set({ cartCount: productTypesCount, cachedCart: cart })
        } catch {
          // ignore error
        }
      },
    }),
    {
      name: 'uom-customer-auth',
      partialize: (state) => ({
        customer: state.customer,
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        isAuthenticated: state.isAuthenticated,
        cartCount: state.cartCount,
        cachedCart: state.cachedCart,
      }),
    },
  ),
)
