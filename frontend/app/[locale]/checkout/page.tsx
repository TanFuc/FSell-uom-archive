'use client'

import React, { useState, useEffect, useMemo, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useLocale } from 'next-intl'
import Link from 'next/link'
import {
  ArrowLeft,
  ShoppingBag,
  ShieldCheck,
  CheckCircle2,
  QrCode,
  MapPin,
  Phone,
  Plus,
  Star,
  Trash2,
  Check,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import {
  useCustomerStore,
  getCustomerShippingAddresses,
  type CustomerShippingAddress,
} from '@/lib/customer-store'
import { PaymentTransferModal } from '@/components/order/PaymentTransferModal'

function CheckoutContent() {
  const router = useRouter()
  const locale = useLocale()
  const searchParams = useSearchParams()
  const itemsParam = searchParams.get('items')
  const { customer, isAuthenticated, accessToken, updateCustomer } = useCustomerStore()

  const [cart, setCart] = useState<any>(null)
  const [loadingCart, setLoadingCart] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [paymentSettings, setPaymentSettings] = useState<any>(null)
  const [createdOrder, setCreatedOrder] = useState<any>(null)
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false)

  // Sổ địa chỉ giao hàng đã lưu của khách
  const [savedAddresses, setSavedAddresses] = useState<CustomerShippingAddress[]>([])
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null)
  const [isSavingAddress, setIsSavingAddress] = useState(false)
  const [isAddingNewAddress, setIsAddingNewAddress] = useState(false)
  const [newAddrLabel, setNewAddrLabel] = useState('')
  const [newAddrRecipient, setNewAddrRecipient] = useState('')
  const [newAddrPhone, setNewAddrPhone] = useState('')
  const [newAddrText, setNewAddrText] = useState('')
  const [newAddrDefault, setNewAddrDefault] = useState(true)
  const [saveEnteredAddress, setSaveEnteredAddress] = useState(false)

  const [formData, setFormData] = useState({
    customerEmail: '',
    customerName: '',
    phoneNumber: '',
    shippingAddress: '',
    note: '',
  })

  const applyAddressToForm = (addr: CustomerShippingAddress, emailFallback?: string | null) => {
    setSelectedAddressId(addr.id)
    setFormData((prev) => ({
      ...prev,
      customerEmail: prev.customerEmail || emailFallback || customer?.email || '',
      customerName: addr.recipientName || prev.customerName || customer?.fullName || '',
      phoneNumber: addr.phone || '',
      shippingAddress: addr.address || '',
    }))
  }

  // Tự động đồng bộ danh sách địa chỉ & điền thông tin giao hàng mặc định
  useEffect(() => {
    if (!isAuthenticated || !customer) return
    const list = getCustomerShippingAddresses(customer)
    setSavedAddresses(list)
    setFormData((prev) => {
      if (prev.customerName || prev.phoneNumber || prev.shippingAddress) {
        return {
          ...prev,
          customerEmail: prev.customerEmail || customer.email || '',
        }
      }
      const def = list.find((item) => item.isDefault) || list[0]
      if (def) {
        setSelectedAddressId(def.id)
        return {
          ...prev,
          customerEmail: customer.email || '',
          customerName: def.recipientName || customer.fullName || '',
          phoneNumber: def.phone || '',
          shippingAddress: def.address || '',
        }
      }
      return {
        ...prev,
        customerEmail: customer.email || '',
        customerName: customer.fullName || '',
        phoneNumber: customer.phone || '',
        shippingAddress: customer.address || '',
      }
    })
  }, [isAuthenticated, customer])

  // Tải hồ sơ mới nhất từ server để đảm bảo sổ địa chỉ luôn cập nhật
  useEffect(() => {
    if (!isAuthenticated || !accessToken) return
    let cancelled = false
    api
      .customerGetMe()
      .then((fresh) => {
        if (cancelled || !fresh) return
        updateCustomer(fresh)
        const list = getCustomerShippingAddresses(fresh)
        setSavedAddresses(list)
        const def = list.find((item) => item.isDefault) || list[0]
        setFormData((prev) => {
          const isBlank = !prev.phoneNumber && !prev.shippingAddress
          if (isBlank && def) {
            setSelectedAddressId(def.id)
            return {
              ...prev,
              customerEmail: prev.customerEmail || fresh.email || '',
              customerName: def.recipientName || fresh.fullName || prev.customerName,
              phoneNumber: def.phone || '',
              shippingAddress: def.address || '',
            }
          }
          return {
            ...prev,
            customerEmail: prev.customerEmail || fresh.email || '',
            customerName: prev.customerName || fresh.fullName || '',
          }
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isAuthenticated, accessToken, updateCustomer])

  const persistAddressesToAccount = async (
    nextList: CustomerShippingAddress[],
    successMessage?: string,
  ): Promise<CustomerShippingAddress[] | null> => {
    if (!isAuthenticated || !customer) return null
    setIsSavingAddress(true)
    try {
      const updated = await api.customerUpdateProfile({
        fullName: customer.fullName || formData.customerName || undefined,
        shippingAddresses: nextList,
      })
      const normalized = getCustomerShippingAddresses(updated)
      updateCustomer({
        ...updated,
        shippingAddresses: normalized,
      })
      setSavedAddresses(normalized)
      if (successMessage) toast.success(successMessage)
      return normalized
    } catch (err: any) {
      const msg = !err?.response
        ? 'Không thể kết nối đến máy chủ để lưu địa chỉ.'
        : Array.isArray(err.response?.data?.message)
        ? err.response.data.message.join(' · ')
        : err.response?.data?.message || 'Không thể lưu sổ địa chỉ lúc này'
      toast.error(msg)
      return null
    } finally {
      setIsSavingAddress(false)
    }
  }

  const handleAddNewAddressInline = async () => {
    const cleanRecipient = newAddrRecipient.trim() || customer?.fullName || formData.customerName
    const cleanPhone = newAddrPhone.trim()
    const cleanAddress = newAddrText.trim()
    if (!cleanRecipient) {
      toast.error('Vui lòng nhập tên người nhận')
      return
    }
    if (!cleanPhone) {
      toast.error('Vui lòng nhập số điện thoại')
      return
    }
    if (!cleanAddress) {
      toast.error('Vui lòng nhập địa chỉ giao hàng chi tiết')
      return
    }

    const newItem: CustomerShippingAddress = {
      id: `addr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: newAddrLabel.trim(),
      recipientName: cleanRecipient,
      phone: cleanPhone,
      address: cleanAddress,
      isDefault: newAddrDefault || savedAddresses.length === 0,
    }

    let nextList = [...savedAddresses, newItem]
    if (newItem.isDefault) {
      nextList = nextList.map((item) => ({ ...item, isDefault: item.id === newItem.id }))
    }

    const saved = await persistAddressesToAccount(nextList, 'Đã lưu địa chỉ giao hàng mới!')
    if (saved) {
      const matched = saved.find((item) => item.id === newItem.id) || saved[saved.length - 1]
      if (matched) applyAddressToForm(matched)
      setIsAddingNewAddress(false)
      setNewAddrLabel('')
      setNewAddrRecipient('')
      setNewAddrPhone('')
      setNewAddrText('')
    }
  }

  const handleSetDefaultAtCheckout = async (id: string) => {
    const nextList = savedAddresses.map((item) => ({ ...item, isDefault: item.id === id }))
    const saved = await persistAddressesToAccount(nextList, 'Đã đặt làm thông tin giao hàng hiện tại!')
    if (saved) {
      const target = saved.find((item) => item.id === id)
      if (target) applyAddressToForm(target)
    }
  }

  const handleDeleteAddressAtCheckout = async (id: string) => {
    const remaining = savedAddresses.filter((item) => item.id !== id)
    const nextList =
      remaining.length > 0 && !remaining.some((item) => item.isDefault)
        ? remaining.map((item, idx) => ({ ...item, isDefault: idx === 0 }))
        : remaining
    const saved = await persistAddressesToAccount(nextList, 'Đã xóa địa chỉ đã lưu')
    if (saved && selectedAddressId === id) {
      const nextDefault = saved.find((item) => item.isDefault) || saved[0]
      if (nextDefault) {
        applyAddressToForm(nextDefault)
      } else {
        setSelectedAddressId(null)
      }
    }
  }

  // Danh sách ID sản phẩm được khách chọn từ giỏ hàng
  const selectedItemIds = useMemo(() => {
    if (!itemsParam) return null
    return itemsParam.split(',').map((s) => s.trim()).filter(Boolean)
  }, [itemsParam])

  useEffect(() => {
    // Generate or retrieve persistent guest sessionId
    let sessionId = typeof window !== 'undefined' ? localStorage.getItem('guest_session_id') : null
    if (!sessionId && typeof window !== 'undefined') {
      sessionId = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
      localStorage.setItem('guest_session_id', sessionId)
    }

    api
      .getCart(sessionId || undefined)
      .then((data) => {
        setCart(data)
      })
      .catch((err) => {
        console.error('Lỗi tải giỏ hàng:', err)
      })
      .finally(() => setLoadingCart(false))

    // Tải cấu hình thanh toán chuyển khoản (Mã QR admin, STK, Ngân hàng)
    api
      .getPaymentSettings()
      .then((settings) => {
        setPaymentSettings(settings)
      })
      .catch(() => {})
  }, [])

  // Lọc các mặt hàng được chọn để đặt
  const itemsToCheckout = useMemo(() => {
    if (!cart?.items) return []
    if (selectedItemIds && selectedItemIds.length > 0) {
      return cart.items.filter((item: any) => selectedItemIds.includes(item.id))
    }
    return cart.items
  }, [cart?.items, selectedItemIds])

  const totalAmount = useMemo(() => {
    return itemsToCheckout.reduce(
      (sum: number, item: any) => sum + item.priceVND * item.quantity,
      0,
    )
  }, [itemsToCheckout])

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    if (name === 'customerName' || name === 'phoneNumber' || name === 'shippingAddress') {
      setSelectedAddressId(null)
    }
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cart || !cart.items || cart.items.length === 0) {
      toast.error('Giỏ hàng của bạn đang trống')
      return
    }

    if (itemsToCheckout.length === 0) {
      toast.error('Không có sản phẩm nào được chọn để thanh toán')
      return
    }

    if (!formData.customerEmail || !formData.customerName || !formData.phoneNumber || !formData.shippingAddress) {
      toast.error('Vui lòng điền đầy đủ các thông tin giao hàng bắt buộc')
      return
    }

    setSubmitting(true)
    try {
      const order = await api.checkoutOrder({
        cartId: cart.id,
        itemIds: selectedItemIds && selectedItemIds.length > 0 ? selectedItemIds : undefined,
        customerEmail: formData.customerEmail,
        customerName: formData.customerName,
        phoneNumber: formData.phoneNumber,
        shippingAddress: formData.shippingAddress,
        note: formData.note,
      })

      // Nếu khách muốn lưu thông tin giao hàng vừa nhập vào sổ địa chỉ cho lần sau
      if (isAuthenticated && customer && saveEnteredAddress && !selectedAddressId) {
        const duplicate = savedAddresses.some(
          (item) =>
            item.phone.trim() === formData.phoneNumber.trim() &&
            item.address.trim().toLowerCase() === formData.shippingAddress.trim().toLowerCase(),
        )
        if (!duplicate) {
          const newEntry: CustomerShippingAddress = {
            id: `addr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            label: savedAddresses.length === 0 ? 'Mặc định' : '',
            recipientName: formData.customerName.trim(),
            phone: formData.phoneNumber.trim(),
            address: formData.shippingAddress.trim(),
            isDefault: savedAddresses.length === 0,
          }
          persistAddressesToAccount([...savedAddresses, newEntry]).catch(() => {})
        }
      }

      toast.success('Đặt hàng thành công! Vui lòng chuyển khoản thanh toán.')
      useCustomerStore.getState().fetchCartCount()
      if (typeof window !== 'undefined' && order?.paymentAccessToken) {
        try {
          if (order.orderNumber) {
            sessionStorage.setItem(`order_access_${order.orderNumber}`, order.paymentAccessToken)
            localStorage.setItem(`order_access_${order.orderNumber}`, order.paymentAccessToken)
          }
          if (order.id) {
            sessionStorage.setItem(`order_access_${order.id}`, order.paymentAccessToken)
            localStorage.setItem(`order_access_${order.id}`, order.paymentAccessToken)
          }
        } catch {}
      }
      // Mở modal quét mã QR chuyển khoản và tải bill
      setCreatedOrder(order)
      setIsPaymentModalOpen(true)
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Có lỗi xảy ra khi tạo đơn hàng')
    } finally {
      setSubmitting(false)
    }
  }

  if (loadingCart) {
    return (
      <div className="min-h-[70vh] bg-white flex flex-col items-center justify-center p-6 text-[#4A4238]">
        <div className="w-8 h-8 border-2 border-[#8C7E6A] border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-xs uppercase tracking-[0.2em] text-[#8C7E6A]">Đang chuẩn bị thông tin thanh toán...</p>
      </div>
    )
  }

  if (!cart || !cart.items || cart.items.length === 0 || itemsToCheckout.length === 0) {
    return (
      <div className="min-h-[70vh] bg-white flex flex-col items-center justify-center p-6 text-center text-[#4A4238]">
        <ShoppingBag className="w-12 h-12 text-[#8C7E6A] stroke-[1.2] mb-3 opacity-60" />
        <h2 className="font-serif text-xl font-light uppercase tracking-wider mb-2">Không có sản phẩm để thanh toán</h2>
        <p className="text-xs text-stone-500 mb-6 font-thin">Hãy chọn những tác phẩm gốm sứ yêu thích trong giỏ hàng trước khi đặt hàng.</p>
        <Link
          href="/shop"
          className="btn text-xs tracking-[0.2em] uppercase px-8 py-3 bg-[#4A4238] text-white hover:bg-[#8C7E6A] transition-colors font-light"
        >
          Tiếp tục mua sắm
        </Link>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white text-[#4A4238] font-sans pb-24 pt-24 sm:pt-28 lg:pt-32">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        {/* Navigation Breadcrumb & Security */}
        <div className="mb-6 flex items-center justify-between">
          <Link
            href="/shop"
            className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em] font-light text-stone-500 hover:text-[#4A4238] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Tiếp tục mua sắm</span>
          </Link>
          <div className="flex items-center gap-1.5 text-xs text-[#8C7E6A]">
            <ShieldCheck className="w-4 h-4" />
            <span className="hidden sm:inline text-[11px] uppercase tracking-wider font-thin">Thanh toán chuyển khoản trước</span>
          </div>
        </div>

        {/* Page Header */}
        <div className="mb-8 pb-6 border-b border-stone-200">
          <span className="text-[10px] uppercase tracking-[0.25em] text-[#8C7E6A] font-thin block mb-1.5 font-serif">
            ƯƠM. Archive Minimalist Ceramic Studio
          </span>
          <h1 className="text-2xl sm:text-3xl font-serif font-light tracking-tight text-[#4A4238]">
            Thanh toán đơn hàng
          </h1>
          <p className="text-xs text-stone-500 mt-1 font-thin">
            Vui lòng xác nhận thông tin nhận hàng và phương thức thanh toán
          </p>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Cột Trái: Thông tin giao nhận */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white border border-stone-200 p-5 sm:p-6 shadow-[0_4px_20px_rgba(74,66,56,0.04)] space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-stone-200">
                <h2 className="font-serif text-sm uppercase tracking-[0.2em] font-light text-[#4A4238]">
                  1. Thông tin giao nhận
                </h2>
                {isAuthenticated && !isAddingNewAddress && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewAddrRecipient(customer?.fullName || formData.customerName || '')
                      setNewAddrPhone('')
                      setNewAddrText('')
                      setNewAddrLabel('')
                      setNewAddrDefault(savedAddresses.length === 0)
                      setIsAddingNewAddress(true)
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 border border-stone-300 text-[#4A4238] hover:border-[#4A4238] hover:bg-[#FAF9F5] transition-colors text-[11px] uppercase tracking-wider font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm địa chỉ mới</span>
                  </button>
                )}
              </div>

              {/* Sổ địa chỉ đã lưu của tài khoản */}
              {isAuthenticated && (savedAddresses.length > 0 || isAddingNewAddress) && (
                <div className="space-y-3 pb-2 border-b border-stone-100">
                  {savedAddresses.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] uppercase tracking-wider text-[#8C7E6A] font-medium">
                        Chọn nhanh từ sổ địa chỉ ({savedAddresses.length})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {savedAddresses.map((addr) => {
                          const isSelected = selectedAddressId === addr.id
                          return (
                            <div
                              key={addr.id}
                              onClick={() => applyAddressToForm(addr)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  applyAddressToForm(addr)
                                }
                              }}
                              className={`cursor-pointer border p-3 text-left transition-all ${
                                isSelected
                                  ? 'border-[#4A4238] bg-[#FAF8F5] ring-1 ring-[#4A4238]/20'
                                  : 'border-stone-200 bg-white hover:border-[#8C7E6A]/60'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-semibold text-[#4A4238] truncate">
                                      {addr.recipientName}
                                    </span>
                                    {addr.label && (
                                      <span className="bg-stone-100 border border-stone-200 px-1.5 py-0.5 text-[10px] text-stone-600">
                                        {addr.label}
                                      </span>
                                    )}
                                    {addr.isDefault && (
                                      <span className="inline-flex items-center gap-0.5 bg-[#4A4238] px-1.5 py-0.5 text-[9px] font-medium text-white uppercase tracking-wider">
                                        <Star className="w-2.5 h-2.5 fill-current" />
                                        Mặc định
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-stone-700 flex items-center gap-1.5">
                                    <Phone className="w-3 h-3 text-[#8C7E6A] shrink-0" />
                                    <span>{addr.phone}</span>
                                  </p>
                                  <p className="text-[11px] text-stone-500 font-light line-clamp-2 flex items-start gap-1.5">
                                    <MapPin className="w-3 h-3 text-[#8C7E6A] shrink-0 mt-0.5" />
                                    <span>{addr.address}</span>
                                  </p>
                                </div>
                                {isSelected && (
                                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#4A4238] text-white">
                                    <Check className="w-3 h-3" />
                                  </span>
                                )}
                              </div>

                              <div
                                className="mt-2 pt-2 border-t border-stone-100 flex items-center justify-between gap-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!addr.isDefault ? (
                                  <button
                                    type="button"
                                    disabled={isSavingAddress}
                                    onClick={() => handleSetDefaultAtCheckout(addr.id)}
                                    className="text-[10px] font-medium text-[#8C7E6A] hover:text-[#4A4238]"
                                  >
                                    Đặt mặc định
                                  </button>
                                ) : (
                                  <span className="text-[10px] text-stone-400">Đang dùng mặc định</span>
                                )}
                                <button
                                  type="button"
                                  disabled={isSavingAddress}
                                  onClick={() => handleDeleteAddressAtCheckout(addr.id)}
                                  className="text-stone-400 hover:text-red-600 p-0.5"
                                  title="Xóa địa chỉ"
                                  aria-label="Xóa địa chỉ"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* Form thêm nhanh địa chỉ mới ngay tại trang đặt hàng */}
                  {isAddingNewAddress && (
                    <div className="border border-[#8C7E6A]/50 bg-[#FAF9F5] p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4A4238]">
                          Thêm địa chỉ giao hàng mới
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsAddingNewAddress(false)}
                          className="text-stone-400 hover:text-[#4A4238]"
                          aria-label="Đóng"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={newAddrLabel}
                          onChange={(e) => setNewAddrLabel(e.target.value)}
                          placeholder="Nhãn gợi nhớ (Nhà riêng, Công ty...)"
                          className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={newAddrRecipient}
                          onChange={(e) => setNewAddrRecipient(e.target.value)}
                          placeholder="Họ và tên người nhận *"
                          className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                        />
                      </div>
                      <input
                        type="tel"
                        value={newAddrPhone}
                        onChange={(e) => setNewAddrPhone(e.target.value)}
                        placeholder="Số điện thoại nhận hàng *"
                        className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newAddrText}
                        onChange={(e) => setNewAddrText(e.target.value)}
                        placeholder="Địa chỉ nhận hàng chi tiết *"
                        className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <label className="flex items-center gap-2 text-[11px] text-[#4A4238] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newAddrDefault}
                            onChange={(e) => setNewAddrDefault(e.target.checked)}
                            className="accent-[#4A4238]"
                          />
                          <span>Đặt làm thông tin giao hàng hiện tại (mặc định)</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsAddingNewAddress(false)}
                            className="px-3 py-1.5 text-stone-500 hover:text-[#4A4238]"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            disabled={isSavingAddress}
                            onClick={handleAddNewAddressInline}
                            className="px-3.5 py-1.5 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 text-[11px] uppercase tracking-wider font-medium"
                          >
                            {isSavingAddress ? 'Đang lưu...' : 'Lưu & Chọn'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-4 text-xs">
                <div>
                  <label className="block uppercase tracking-wider text-stone-600 mb-1.5 font-thin">
                    Họ và tên người nhận <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="customerName"
                    value={formData.customerName}
                    onChange={handleChange}
                    required
                    placeholder="Nguyễn Văn A"
                    className="w-full px-3.5 py-2.5 bg-white border border-stone-200 font-thin focus:border-[#8C7E6A] focus:outline-none transition-colors"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block uppercase tracking-wider text-stone-600 mb-1.5 font-thin">
                      Số điện thoại <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="tel"
                      name="phoneNumber"
                      value={formData.phoneNumber}
                      onChange={handleChange}
                      required
                      placeholder="0912 345 678"
                      className="w-full px-3.5 py-2.5 bg-white border border-stone-200 font-thin focus:border-[#8C7E6A] focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block uppercase tracking-wider text-stone-600 mb-1.5 font-thin">
                      Địa chỉ Email <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      name="customerEmail"
                      value={formData.customerEmail}
                      onChange={handleChange}
                      required
                      placeholder="email@example.com"
                      className="w-full px-3.5 py-2.5 bg-white border border-stone-200 font-thin focus:border-[#8C7E6A] focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label className="block uppercase tracking-wider text-stone-600 mb-1.5 font-thin">
                    Địa chỉ nhận hàng chi tiết <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="shippingAddress"
                    value={formData.shippingAddress}
                    onChange={handleChange}
                    required
                    placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành phố"
                    className="w-full px-3.5 py-2.5 bg-white border border-stone-200 font-thin focus:border-[#8C7E6A] focus:outline-none transition-colors"
                  />
                  {isAuthenticated && !selectedAddressId && (
                    <label className="mt-2 flex items-center gap-2 text-[11px] text-[#4A4238] cursor-pointer select-none font-normal">
                      <input
                        type="checkbox"
                        checked={saveEnteredAddress}
                        onChange={(e) => setSaveEnteredAddress(e.target.checked)}
                        className="accent-[#4A4238]"
                      />
                      <span>Lưu số điện thoại &amp; địa chỉ này vào sổ địa chỉ cho các đơn hàng sau</span>
                    </label>
                  )}
                </div>

                <div>
                  <label className="block uppercase tracking-wider text-stone-600 mb-1.5 font-thin">
                    Ghi chú đơn hàng (Tùy chọn)
                  </label>
                  <textarea
                    name="note"
                    value={formData.note}
                    onChange={handleChange}
                    rows={2}
                    placeholder="Ví dụ: Giao giờ hành chính, gọi điện trước khi giao..."
                    className="w-full px-3.5 py-2.5 bg-white border border-stone-200 font-thin focus:border-[#8C7E6A] focus:outline-none transition-colors resize-none"
                  />
                </div>
              </div>
            </div>

            {/* Phương thức thanh toán - Chỉ có Non-COD chuyển khoản */}
            <div className="bg-white border border-stone-200 p-5 sm:p-6 shadow-[0_4px_20px_rgba(74,66,56,0.04)]">
              <h3 className="font-serif text-xs uppercase tracking-[0.2em] font-light text-[#8C7E6A] mb-2">
                Phương thức thanh toán
              </h3>
              <div className="flex items-start gap-3 p-3.5 border border-[#8C7E6A] bg-[#FAF8F5] text-xs">
                <CheckCircle2 className="w-4 h-4 text-[#8C7E6A] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-medium text-[#4A4238]">
                    Chuyển khoản ngân hàng (Thanh toán trước / Non-COD)
                  </p>
                  <p className="text-[11px] text-stone-500 leading-relaxed font-thin">
                    Sau khi bấm đặt hàng, hệ thống sẽ hiển thị mã QR và số tài khoản để quý khách chuyển tiền. Quý khách vui lòng tải ảnh biên nhận chuyển khoản để được xác nhận đơn nhanh nhất.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Cột Phải: Tóm tắt đơn hàng */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-stone-200 p-5 sm:p-6 shadow-[0_4px_20px_rgba(74,66,56,0.04)] sticky top-20">
              <div className="flex items-center justify-between pb-3 border-b border-stone-200 mb-4">
                <h2 className="font-serif text-sm uppercase tracking-[0.2em] font-light text-[#4A4238]">
                  Đơn hàng ({itemsToCheckout.length})
                </h2>
                {selectedItemIds && selectedItemIds.length > 0 && cart.items.length > itemsToCheckout.length && (
                  <span className="text-[10px] text-[#8C7E6A] bg-[#8C7E6A]/10 px-2 py-0.5 font-thin">
                    Chọn {itemsToCheckout.length}/{cart.items.length} món
                  </span>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 pr-1">
                {itemsToCheckout.map((item: any) => {
                  const rawImages = item.product?.images
                  let itemImg: string | null = null
                  if (Array.isArray(rawImages) && rawImages.length > 0) {
                    itemImg = typeof rawImages[0] === 'string' ? rawImages[0] : rawImages[0]?.src || null
                  } else if (typeof rawImages === 'string') {
                    try {
                      const parsed = JSON.parse(rawImages)
                      if (Array.isArray(parsed) && parsed.length > 0) itemImg = parsed[0]
                    } catch {
                      itemImg = rawImages
                    }
                  }
                  if (!itemImg && item.product?.hoverImage) {
                    itemImg = item.product.hoverImage
                  }

                  return (
                    <div key={item.id} className="py-3 flex items-center justify-between text-xs gap-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-12 h-12 bg-stone-50 border border-stone-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {itemImg ? (
                            <img
                              src={itemImg}
                              alt={item.product?.nameVi || 'Sản phẩm'}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <ShoppingBag className="w-4 h-4 text-stone-300" />
                          )}
                        </div>
                        <div className="min-w-0 pr-2">
                          <p className="font-sans font-semibold text-xs text-[#4A4238] truncate" title={item.product?.nameVi}>
                            {item.product?.nameVi}
                          </p>
                          <p className="text-stone-400 text-[11px] mt-0.5 font-thin">SL: {item.quantity}</p>
                        </div>
                      </div>
                      <div className="font-sans font-semibold text-xs text-stone-800 shrink-0 whitespace-nowrap text-right pl-2">
                        {(item.priceVND * item.quantity).toLocaleString('vi-VN')} ₫
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="border-t border-stone-200 pt-4 mt-4 space-y-2 text-xs font-thin">
                <div className="flex justify-between text-stone-500">
                  <span>Tạm tính</span>
                  <span className="font-sans font-medium text-stone-700">{totalAmount.toLocaleString('vi-VN')} ₫</span>
                </div>
                <div className="flex justify-between text-stone-500">
                  <span>Phí vận chuyển</span>
                  <span className="text-stone-700">Miễn phí (Tiêu chuẩn)</span>
                </div>
                <div className="border-t border-stone-200 pt-3 flex justify-between items-baseline font-medium text-sm">
                  <span className="uppercase tracking-wider font-serif">Tổng cộng</span>
                  <span className="font-sans text-lg sm:text-xl font-bold text-[#8C7E6A]">
                    {totalAmount.toLocaleString('vi-VN')} ₫
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-6 py-3.5 px-4 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-400 transition-colors uppercase tracking-[0.25em] text-xs font-medium text-center shadow-sm flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Đang tạo đơn hàng...</span>
                  </>
                ) : (
                  <>
                    <QrCode className="w-4 h-4 text-[#D8CFBE]" />
                    <span>Đặt hàng & Chuyển khoản ({itemsToCheckout.length})</span>
                  </>
                )}
              </button>

              <p className="text-[10px] text-stone-400 text-center mt-3 leading-relaxed font-thin">
                Nhấn "Đặt hàng & Chuyển khoản" đồng nghĩa với việc bạn đồng ý với chính sách mua hàng và bảo mật của ƯƠM. Archive.
              </p>
            </div>
          </div>
        </form>

        {/* Modal Quét mã QR & Tải ảnh biên nhận */}
        {createdOrder && (
          <PaymentTransferModal
            isOpen={isPaymentModalOpen}
            onClose={() => {
              setIsPaymentModalOpen(false)
              router.push(`/${locale}/order-tracking/${createdOrder.orderNumber || createdOrder.id}?access=${createdOrder.paymentAccessToken}`)
            }}
            orderNumber={createdOrder.orderNumber}
            paymentAccessToken={createdOrder.paymentAccessToken}
            totalVND={createdOrder.totalVND}
            paymentSettings={paymentSettings}
            onSuccess={(updated) => {
              setIsPaymentModalOpen(false)
              router.push(
                `/${locale}/order-tracking/${updated?.orderNumber || createdOrder.orderNumber || createdOrder.id}?access=${createdOrder.paymentAccessToken}`,
              )
            }}
            onSkip={() => {
              setIsPaymentModalOpen(false)
              router.push(`/${locale}/order-tracking/${createdOrder.orderNumber || createdOrder.id}?access=${createdOrder.paymentAccessToken}`)
            }}
          />
        )}
      </div>
    </div>
  )
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] bg-white flex flex-col items-center justify-center p-6 text-[#4A4238]">
          <div className="w-8 h-8 border-2 border-[#8C7E6A] border-t-transparent rounded-full animate-spin mb-3" />
          <p className="text-xs uppercase tracking-[0.2em] text-[#8C7E6A]">Đang chuẩn bị thông tin thanh toán...</p>
        </div>
      }
    >
      <CheckoutContent />
    </Suspense>
  )
}
