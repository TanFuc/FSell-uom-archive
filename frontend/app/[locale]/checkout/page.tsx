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
  Pencil,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import {
  isValidVietnamesePhone,
  normalizeVietnamesePhone,
  sanitizePhoneInput,
  VN_PHONE_ERROR_MESSAGE,
} from '@/lib/vn-phone'
import {
  useCustomerStore,
  getCustomerShippingAddresses,
  type CustomerShippingAddress,
} from '@/lib/customer-store'
import { PaymentTransferModal } from '@/components/order/PaymentTransferModal'

function formatCheckoutError(err: any, fallback: string): string {
  if (!err?.response) {
    return 'Không thể kết nối đến máy chủ. Vui lòng thử lại sau.'
  }
  const msg = err.response?.data?.message
  if (Array.isArray(msg) && msg.length > 0) return msg.join(' · ')
  if (typeof msg === 'string' && msg.trim()) return msg
  return fallback
}

function CheckoutContent() {
  const router = useRouter()
  const locale = useLocale()
  const searchParams = useSearchParams()
  const itemsParam = searchParams.get('items')
  const { customer, isAuthenticated, updateCustomer } = useCustomerStore()

  const [cart, setCart] = useState<any>(null)
  const [loadingCart, setLoadingCart] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [paymentSettings, setPaymentSettings] = useState<any>(null)
  const [createdOrder, setCreatedOrder] = useState<any>(null)
  const [isConfirmOrderOpen, setIsConfirmOrderOpen] = useState(false)
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false)

  // Sổ địa chỉ giao hàng đã lưu (từ bảng lịch sử không xóa ở backend)
  const [savedAddresses, setSavedAddresses] = useState<CustomerShippingAddress[]>([])
  const [isLoadingAddresses, setIsLoadingAddresses] = useState(false)
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null)
  const [isSavingAddress, setIsSavingAddress] = useState(false)

  // Form thêm / sửa địa chỉ ngay trong list
  const [isAddressFormOpen, setIsAddressFormOpen] = useState(false)
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null)
  const [addrLabel, setAddrLabel] = useState('')
  const [addrRecipient, setAddrRecipient] = useState('')
  const [addrPhone, setAddrPhone] = useState('')
  const [addrText, setAddrText] = useState('')
  const [addrDefault, setAddrDefault] = useState(true)

  // Form dự phòng cho khách chưa có địa chỉ đã lưu (hoặc khách vãng lai)
  const [formData, setFormData] = useState({
    customerEmail: '',
    customerName: '',
    phoneNumber: '',
    shippingAddress: '',
    note: '',
  })

  const selectedAddress = useMemo(() => {
    if (savedAddresses.length === 0) return null
    return (
      savedAddresses.find((item) => item.id === selectedAddressId) ||
      savedAddresses.find((item) => item.isDefault) ||
      savedAddresses[0] ||
      null
    )
  }, [savedAddresses, selectedAddressId])

  const useSavedAddressMode = isAuthenticated && savedAddresses.length > 0

  const syncAddressesState = (nextRaw: CustomerShippingAddress[], selectId?: string | null) => {
    const valid = getCustomerShippingAddresses({
      ...(customer || { id: '', email: null, fullName: '' }),
      shippingAddresses: nextRaw,
    })
    setSavedAddresses(valid)
    const defaultAddr = valid.find((item) => item.isDefault) || valid[0] || null
    updateCustomer({
      phone: defaultAddr?.phone ?? customer?.phone ?? null,
      address: defaultAddr?.address ?? null,
      shippingAddresses: valid,
    })
    if (selectId && valid.some((item) => item.id === selectId)) {
      setSelectedAddressId(selectId)
    } else if (defaultAddr) {
      setSelectedAddressId(defaultAddr.id)
    } else {
      setSelectedAddressId(null)
    }
  }

  // Đồng bộ nhanh từ store
  useEffect(() => {
    if (!isAuthenticated || !customer) return
    const list = getCustomerShippingAddresses(customer)
    setSavedAddresses(list)
    if (list.length > 0) {
      setSelectedAddressId((prev) =>
        prev && list.some((item) => item.id === prev)
          ? prev
          : (list.find((item) => item.isDefault) || list[0]).id,
      )
    } else {
      setFormData((prev) => ({
        ...prev,
        customerName: prev.customerName || customer.fullName || '',
        phoneNumber: prev.phoneNumber || customer.phone || '',
        shippingAddress: prev.shippingAddress || customer.address || '',
      }))
    }
  }, [isAuthenticated, customer])

  // Tải hồ sơ & sổ địa chỉ mới nhất từ backend
  useEffect(() => {
    if (!isAuthenticated) return
    let cancelled = false
    setIsLoadingAddresses(true)
    Promise.all([
      api.customerGetMe().catch(() => null),
      api.customerGetShippingAddresses().catch(() => null),
    ])
      .then(([freshMe, freshList]) => {
        if (cancelled) return
        const resolvedList = Array.isArray(freshList)
          ? freshList
          : freshMe
          ? getCustomerShippingAddresses(freshMe)
          : []

        if (freshMe) {
          updateCustomer({
            ...freshMe,
            shippingAddresses: resolvedList,
          })
        } else if (Array.isArray(freshList)) {
          updateCustomer({ shippingAddresses: resolvedList })
        }

        const list = getCustomerShippingAddresses({
          ...(freshMe || customer || { id: '', email: null, fullName: '' }),
          shippingAddresses: resolvedList,
        })
        setSavedAddresses(list)
        if (list.length > 0) {
          setSelectedAddressId((prev) =>
            prev && list.some((item) => item.id === prev)
              ? prev
              : (list.find((item) => item.isDefault) || list[0]).id,
          )
        } else if (freshMe) {
          setFormData((prev) => ({
            ...prev,
            customerName: prev.customerName || freshMe.fullName || '',
            phoneNumber: prev.phoneNumber || freshMe.phone || '',
            shippingAddress: prev.shippingAddress || freshMe.address || '',
          }))
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAddresses(false)
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  // Danh sách ID sản phẩm được khách chọn từ giỏ hàng
  const selectedItemIds = useMemo(() => {
    if (!itemsParam) return null
    return itemsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }, [itemsParam])

  useEffect(() => {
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

    api
      .getPaymentSettings()
      .then((settings) => {
        setPaymentSettings(settings)
      })
      .catch(() => {})
  }, [])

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
    setFormData((prev) => ({
      ...prev,
      [name]: name === 'phoneNumber' ? sanitizePhoneInput(value) : value,
    }))
  }

  const openAddAddressForm = () => {
    setEditingAddressId(null)
    setAddrLabel('')
    setAddrRecipient(customer?.fullName || formData.customerName || '')
    setAddrPhone('')
    setAddrText('')
    setAddrDefault(savedAddresses.length === 0)
    setIsAddressFormOpen(true)
  }

  const openEditAddressForm = (addr: CustomerShippingAddress) => {
    setEditingAddressId(addr.id)
    setAddrLabel(addr.label || '')
    setAddrRecipient(addr.recipientName || customer?.fullName || '')
    setAddrPhone(addr.phone || '')
    setAddrText(addr.address || '')
    setAddrDefault(addr.isDefault)
    setIsAddressFormOpen(true)
  }

  const handleSaveAddressInline = async () => {
    const cleanRecipient = addrRecipient.trim()
    const cleanPhone = normalizeVietnamesePhone(addrPhone)
    const cleanAddress = addrText.trim()

    if (!cleanRecipient) {
      toast.error('Vui lòng nhập họ và tên người nhận')
      return
    }
    if (!cleanPhone) {
      toast.error('Vui lòng nhập số điện thoại nhận hàng')
      return
    }
    if (!isValidVietnamesePhone(cleanPhone)) {
      toast.error(VN_PHONE_ERROR_MESSAGE)
      return
    }
    if (!cleanAddress) {
      toast.error('Vui lòng nhập địa chỉ nhận hàng chi tiết')
      return
    }

    setIsSavingAddress(true)
    try {
      const payload = {
        label: addrLabel.trim(),
        recipientName: cleanRecipient,
        phone: cleanPhone,
        address: cleanAddress,
        isDefault: addrDefault || savedAddresses.length === 0,
      }
      const res = editingAddressId
        ? await api.customerUpdateShippingAddress(editingAddressId, payload)
        : await api.customerCreateShippingAddress(payload)

      syncAddressesState(res.shippingAddresses || [], res.address?.id)
      toast.success(
        editingAddressId ? 'Đã cập nhật địa chỉ giao hàng!' : 'Đã thêm địa chỉ giao hàng mới!',
      )
      setIsAddressFormOpen(false)
      setEditingAddressId(null)
    } catch (err: any) {
      toast.error(formatCheckoutError(err, 'Không thể lưu địa chỉ giao hàng lúc này'))
    } finally {
      setIsSavingAddress(false)
    }
  }

  const handleSetDefaultAtCheckout = async (id: string) => {
    setIsSavingAddress(true)
    try {
      const res = await api.customerSetDefaultShippingAddress(id)
      syncAddressesState(res.shippingAddresses || [], id)
      toast.success('Đã đặt làm thông tin giao hàng hiện tại!')
    } catch (err: any) {
      toast.error(formatCheckoutError(err, 'Không thể cập nhật địa chỉ mặc định'))
    } finally {
      setIsSavingAddress(false)
    }
  }

  const handleDeleteAddressAtCheckout = async (id: string) => {
    setIsSavingAddress(true)
    try {
      const res = await api.customerDeleteShippingAddress(id)
      const nextId = selectedAddressId === id ? null : selectedAddressId
      syncAddressesState(res.shippingAddresses || [], nextId)
      toast.success('Đã xóa địa chỉ khỏi danh sách')
    } catch (err: any) {
      toast.error(formatCheckoutError(err, 'Không thể xóa địa chỉ lúc này'))
    } finally {
      setIsSavingAddress(false)
    }
  }

  // Tính toán thông tin giao hàng thực tế sẽ gửi lên đơn hàng
  const activeShippingInfo = useMemo(() => {
    if (useSavedAddressMode && selectedAddress) {
      return {
        customerName: selectedAddress.recipientName.trim(),
        phoneNumber: selectedAddress.phone.trim(),
        shippingAddress: selectedAddress.address.trim(),
      }
    }
    return {
      customerName: formData.customerName.trim(),
      phoneNumber: formData.phoneNumber.trim(),
      shippingAddress: formData.shippingAddress.trim(),
    }
  }, [useSavedAddressMode, selectedAddress, formData])

  const hasCompleteShippingInfo = Boolean(
    activeShippingInfo.customerName &&
      isValidVietnamesePhone(activeShippingInfo.phoneNumber) &&
      activeShippingInfo.shippingAddress &&
      (isAuthenticated || formData.customerEmail.trim()),
  )

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!cart || !cart.items || cart.items.length === 0) {
      toast.error('Giỏ hàng của bạn đang trống')
      return
    }

    if (itemsToCheckout.length === 0) {
      toast.error('Không có sản phẩm nào được chọn để thanh toán')
      return
    }

    if (
      !activeShippingInfo.customerName ||
      !activeShippingInfo.phoneNumber ||
      !activeShippingInfo.shippingAddress
    ) {
      toast.error('Vui lòng có đầy đủ họ tên người nhận, số điện thoại và địa chỉ giao hàng')
      return
    }

    if (!isValidVietnamesePhone(activeShippingInfo.phoneNumber)) {
      toast.error(VN_PHONE_ERROR_MESSAGE)
      return
    }

    if (!isAuthenticated && !formData.customerEmail.trim()) {
      toast.error('Vui lòng nhập địa chỉ email nhận thông tin đơn hàng')
      return
    }

    // Mở bước xác nhận thông tin đơn hàng trước khi tạo đơn & hiển thị QR chuyển khoản
    setIsConfirmOrderOpen(true)
  }

  const handleConfirmCheckout = async () => {
    if (!cart || submitting) return
    setSubmitting(true)
    try {
      // Nếu khách đã đăng nhập nhưng chưa có địa chỉ trong sổ, lưu luôn vào bảng lịch sử địa chỉ
      if (isAuthenticated && savedAddresses.length === 0) {
        try {
          const res = await api.customerCreateShippingAddress({
            label: 'Mặc định',
            recipientName: activeShippingInfo.customerName,
            phone: activeShippingInfo.phoneNumber,
            address: activeShippingInfo.shippingAddress,
            isDefault: true,
          })
          syncAddressesState(res.shippingAddresses || [], res.address?.id)
        } catch {}
      }

      const order = await api.checkoutOrder({
        cartId: cart.id,
        itemIds: selectedItemIds && selectedItemIds.length > 0 ? selectedItemIds : undefined,
        ...(isAuthenticated ? {} : { customerEmail: formData.customerEmail.trim() }),
        customerName: activeShippingInfo.customerName,
        phoneNumber: activeShippingInfo.phoneNumber,
        shippingAddress: activeShippingInfo.shippingAddress,
        note: formData.note,
      })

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
      setIsConfirmOrderOpen(false)
      setCreatedOrder(order)
      setIsPaymentModalOpen(true)
    } catch (err: any) {
      toast.error(formatCheckoutError(err, 'Có lỗi xảy ra khi tạo đơn hàng'))
    } finally {
      setSubmitting(false)
    }
  }

  if (loadingCart) {
    return (
      <div className="min-h-[70vh] bg-white flex flex-col items-center justify-center p-6 text-[#4A4238]">
        <div className="w-8 h-8 border-2 border-[#8C7E6A] border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-xs uppercase tracking-[0.2em] text-[#8C7E6A]">
          Đang chuẩn bị thông tin thanh toán...
        </p>
      </div>
    )
  }

  if (!cart || !cart.items || cart.items.length === 0 || itemsToCheckout.length === 0) {
    return (
      <div className="min-h-[70vh] bg-white flex flex-col items-center justify-center p-6 text-center text-[#4A4238]">
        <ShoppingBag className="w-12 h-12 text-[#8C7E6A] stroke-[1.2] mb-3 opacity-60" />
        <h2 className="font-serif text-xl font-light uppercase tracking-wider mb-2">
          Không có sản phẩm để thanh toán
        </h2>
        <p className="text-xs text-stone-500 mb-6 font-thin">
          Hãy chọn những tác phẩm gốm sứ yêu thích trong giỏ hàng trước khi đặt hàng.
        </p>
        <Link
          href={`/${locale}/shop`}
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
            href={`/${locale}/shop`}
            className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em] font-light text-stone-500 hover:text-[#4A4238] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Tiếp tục mua sắm</span>
          </Link>
          <div className="flex items-center gap-1.5 text-xs text-[#8C7E6A]">
            <ShieldCheck className="w-4 h-4" />
            <span className="hidden sm:inline text-[11px] uppercase tracking-wider font-thin">
              Thanh toán chuyển khoản trước
            </span>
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
                {isAuthenticated && !isAddressFormOpen && (
                  <button
                    type="button"
                    onClick={openAddAddressForm}
                    className="inline-flex items-center gap-1 px-2.5 py-1 border border-stone-300 text-[#4A4238] hover:border-[#4A4238] hover:bg-[#FAF9F5] transition-colors text-[11px] uppercase tracking-wider font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm địa chỉ mới</span>
                  </button>
                )}
              </div>

              {/* CHẾ ĐỘ 1: Đã có sổ địa chỉ -> Chỉ hiển thị danh sách chọn/sửa/thêm (ẩn các ô nhập thủ công + email) */}
              {useSavedAddressMode && (
                <div className="space-y-3">
                  <p className="text-[11px] uppercase tracking-wider text-[#8C7E6A] font-medium">
                    Chọn nhanh từ sổ địa chỉ ({savedAddresses.length})
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {savedAddresses.map((addr) => {
                      const isSelected = selectedAddress?.id === addr.id
                      return (
                        <div
                          key={addr.id}
                          onClick={() => setSelectedAddressId(addr.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setSelectedAddressId(addr.id)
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
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSavingAddress}
                                onClick={() => openEditAddressForm(addr)}
                                className="inline-flex items-center gap-0.5 text-[10px] text-stone-500 hover:text-[#4A4238] p-0.5"
                                title="Thay đổi địa chỉ"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Sửa</span>
                              </button>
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
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Form thêm mới / chỉnh sửa địa chỉ ngay trong list */}
              {isAuthenticated && isAddressFormOpen && (
                <div className="border border-[#8C7E6A]/50 bg-[#FAF9F5] p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4A4238]">
                      {editingAddressId ? 'Thay đổi thông tin địa chỉ' : 'Thêm địa chỉ giao hàng mới'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddressFormOpen(false)
                        setEditingAddressId(null)
                      }}
                      className="text-stone-400 hover:text-[#4A4238]"
                      aria-label="Đóng"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={addrLabel}
                      onChange={(e) => setAddrLabel(e.target.value)}
                      placeholder="Nhãn gợi nhớ (Nhà riêng, Công ty...)"
                      className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={addrRecipient}
                      onChange={(e) => setAddrRecipient(e.target.value)}
                      placeholder="Họ và tên người nhận *"
                      className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                    />
                  </div>
                  <div>
                    <input
                      type="tel"
                      inputMode="tel"
                      maxLength={14}
                      value={addrPhone}
                      onChange={(e) => setAddrPhone(sanitizePhoneInput(e.target.value))}
                      placeholder="Số điện thoại Việt Nam (VD: 0912345678) *"
                      className={`w-full px-3 py-2 bg-white border focus:outline-none ${
                        addrPhone.trim() && !isValidVietnamesePhone(addrPhone)
                          ? 'border-red-400 focus:border-red-500'
                          : 'border-stone-200 focus:border-[#4A4238]'
                      }`}
                    />
                    {addrPhone.trim() && !isValidVietnamesePhone(addrPhone) && (
                      <p className="mt-1 text-[10px] text-red-500">
                        Phải là số điện thoại Việt Nam gồm 10 chữ số (03, 05, 07, 08, 09)
                      </p>
                    )}
                  </div>
                  <input
                    type="text"
                    value={addrText}
                    onChange={(e) => setAddrText(e.target.value)}
                    placeholder="Địa chỉ nhận hàng chi tiết *"
                    className="w-full px-3 py-2 bg-white border border-stone-200 focus:border-[#4A4238] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="flex items-center gap-2 text-[11px] text-[#4A4238] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={addrDefault}
                        onChange={(e) => setAddrDefault(e.target.checked)}
                        className="accent-[#4A4238]"
                      />
                      <span>Đặt làm thông tin giao hàng hiện tại (mặc định)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddressFormOpen(false)
                          setEditingAddressId(null)
                        }}
                        className="px-3 py-1.5 text-stone-500 hover:text-[#4A4238]"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={isSavingAddress}
                        onClick={handleSaveAddressInline}
                        className="px-3.5 py-1.5 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 text-[11px] uppercase tracking-wider font-medium"
                      >
                        {isSavingAddress ? 'Đang lưu...' : 'Lưu & Chọn'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Trạng thái đang tải sổ địa chỉ lần đầu */}
              {isAuthenticated && isLoadingAddresses && savedAddresses.length === 0 && (
                <div className="border border-stone-200 bg-[#FAF9F5]/60 p-4 text-center text-xs text-stone-500 font-light">
                  Đang tải sổ địa chỉ đã lưu...
                </div>
              )}

              {/* CHẾ ĐỘ 2: Chưa có địa chỉ đã lưu (hoặc khách vãng lai) -> Nhập lần đầu (KHÔNG hiện Email nếu đã đăng nhập) */}
              {!useSavedAddressMode && !isAddressFormOpen && !(isAuthenticated && isLoadingAddresses) && (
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

                  <div className={isAuthenticated ? '' : 'grid grid-cols-1 sm:grid-cols-2 gap-4'}>
                    <div>
                      <label className="block uppercase tracking-wider text-stone-600 mb-1.5 font-thin">
                        Số điện thoại <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="tel"
                        inputMode="tel"
                        maxLength={14}
                        name="phoneNumber"
                        value={formData.phoneNumber}
                        onChange={handleChange}
                        required
                        placeholder="0912345678"
                        className={`w-full px-3.5 py-2.5 bg-white border font-thin focus:outline-none transition-colors ${
                          formData.phoneNumber.trim() && !isValidVietnamesePhone(formData.phoneNumber)
                            ? 'border-red-400 focus:border-red-500'
                            : 'border-stone-200 focus:border-[#8C7E6A]'
                        }`}
                      />
                      {formData.phoneNumber.trim() &&
                        !isValidVietnamesePhone(formData.phoneNumber) && (
                          <p className="mt-1 text-[10px] text-red-500 font-normal">
                            Phải là số điện thoại Việt Nam gồm 10 chữ số (03, 05, 07, 08, 09)
                          </p>
                        )}
                    </div>

                    {!isAuthenticated && (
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
                    )}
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
                  </div>
                </div>
              )}

              {/* Ghi chú đơn hàng (luôn hiển thị) */}
              <div className="text-xs pt-2 border-t border-stone-100">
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
                {selectedItemIds &&
                  selectedItemIds.length > 0 &&
                  cart.items.length > itemsToCheckout.length && (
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
                    itemImg =
                      typeof rawImages[0] === 'string' ? rawImages[0] : rawImages[0]?.src || null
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
                    <div
                      key={item.id}
                      className="py-3 flex items-center justify-between text-xs gap-3"
                    >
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
                          <p
                            className="font-sans font-semibold text-xs text-[#4A4238] truncate"
                            title={item.product?.nameVi}
                          >
                            {item.product?.nameVi}
                          </p>
                          <p className="text-stone-400 text-[11px] mt-0.5 font-thin">
                            SL: {item.quantity}
                          </p>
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
                  <span className="font-sans font-medium text-stone-700">
                    {totalAmount.toLocaleString('vi-VN')} ₫
                  </span>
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

              {!hasCompleteShippingInfo && (
                <p className="mt-4 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2">
                  Vui lòng chọn hoặc nhập đầy đủ họ tên, số điện thoại và địa chỉ giao hàng để đặt đơn.
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || !hasCompleteShippingInfo}
                className="w-full mt-5 py-3.5 px-4 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 disabled:cursor-not-allowed transition-colors uppercase tracking-[0.25em] text-xs font-medium text-center shadow-sm flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Đang tạo đơn hàng...</span>
                  </>
                ) : (
                  <>
                    <QrCode className="w-4 h-4 text-[#D8CFBE]" />
                    <span>Đặt hàng &amp; Chuyển khoản ({itemsToCheckout.length})</span>
                  </>
                )}
              </button>

              <p className="text-[10px] text-stone-400 text-center mt-3 leading-relaxed font-thin">
                Nhấn &quot;Đặt hàng &amp; Chuyển khoản&quot; đồng nghĩa với việc bạn đồng ý với chính sách mua hàng và bảo mật của ƯƠM. Archive.
              </p>
            </div>
          </div>
        </form>

        {/* Bước xác nhận thông tin đơn hàng trước khi tạo mã QR thanh toán */}
        {isConfirmOrderOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="fixed inset-0 bg-neutral-900/60 backdrop-blur-sm"
              onClick={() => !submitting && setIsConfirmOrderOpen(false)}
            />
            <div className="relative z-10 w-full max-w-lg bg-white border border-stone-200 shadow-2xl rounded-sm overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-[#FAF9F5] border-b border-stone-200 px-6 py-4 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-[0.22em] text-[#8C7E6A] font-serif block">
                    Kiểm tra trước khi thanh toán
                  </span>
                  <h3 className="text-base font-serif font-medium text-[#4A4238] mt-0.5">
                    Xác nhận thông tin đơn hàng
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setIsConfirmOrderOpen(false)}
                  className="p-1 text-stone-400 hover:text-[#4A4238]"
                  aria-label="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 sm:p-6 space-y-4 max-h-[calc(100dvh_-_12rem)] overflow-y-auto text-xs">
                <div className="bg-[#FAF9F6] border border-stone-200 p-4 space-y-2">
                  <p className="text-[10px] uppercase tracking-[0.18em] text-[#8C7E6A] font-semibold">
                    Thông tin nhận hàng
                  </p>
                  <div className="space-y-1 text-[#4A4238]">
                    <p className="font-semibold text-sm">{activeShippingInfo.customerName}</p>
                    <p className="flex items-center gap-1.5 text-stone-700">
                      <Phone className="w-3.5 h-3.5 text-[#8C7E6A] shrink-0" />
                      <span>{normalizeVietnamesePhone(activeShippingInfo.phoneNumber)}</span>
                    </p>
                    <p className="flex items-start gap-1.5 text-stone-600 font-light">
                      <MapPin className="w-3.5 h-3.5 text-[#8C7E6A] shrink-0 mt-0.5" />
                      <span>{activeShippingInfo.shippingAddress}</span>
                    </p>
                    {formData.note.trim() && (
                      <p className="text-[11px] text-stone-500 pt-1 border-t border-stone-200/70">
                        <span className="font-medium text-stone-700">Ghi chú:</span> {formData.note.trim()}
                      </p>
                    )}
                  </div>
                </div>

                <div className="border border-stone-200 divide-y divide-stone-100">
                  <div className="px-4 py-2.5 bg-stone-50 text-[10px] uppercase tracking-[0.18em] text-stone-500 font-medium">
                    Sản phẩm đặt mua ({itemsToCheckout.length})
                  </div>
                  {itemsToCheckout.map((item: any) => (
                    <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-[#4A4238] truncate">{item.product?.nameVi}</p>
                        <p className="text-[11px] text-stone-400">Số lượng: {item.quantity}</p>
                      </div>
                      <span className="font-semibold text-stone-800 whitespace-nowrap">
                        {(item.priceVND * item.quantity).toLocaleString('vi-VN')} ₫
                      </span>
                    </div>
                  ))}
                  <div className="px-4 py-3 bg-[#FAF9F5] flex items-center justify-between">
                    <span className="uppercase tracking-wider font-serif text-xs text-[#4A4238]">
                      Tổng thanh toán
                    </span>
                    <span className="text-base font-bold text-[#8C7E6A]">
                      {totalAmount.toLocaleString('vi-VN')} ₫
                    </span>
                  </div>
                </div>

                <p className="text-[11px] text-stone-500 font-light leading-relaxed">
                  Đơn hàng sẽ được lưu vào mục <strong>Đơn hàng của tôi</strong> ngay khi xác nhận để bạn có thể theo dõi hoặc quét lại mã QR bất cứ lúc nào.
                </p>
              </div>

              <div className="px-5 sm:px-6 py-4 border-t border-stone-200 bg-[#FAF9F5] flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setIsConfirmOrderOpen(false)}
                  className="px-4 py-2.5 border border-stone-300 bg-white text-[#4A4238] hover:border-[#4A4238] text-xs uppercase tracking-wider font-medium"
                >
                  Quay lại chỉnh sửa
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmCheckout}
                  className="px-5 py-2.5 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 text-xs uppercase tracking-[0.18em] font-medium flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Đang tạo đơn...</span>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-4 h-4 text-[#D8CFBE]" />
                      <span>Xác nhận &amp; Lấy mã QR</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Quét mã QR & Tải ảnh biên nhận */}
        {createdOrder && (
          <PaymentTransferModal
            isOpen={isPaymentModalOpen}
            onClose={() => {
              setIsPaymentModalOpen(false)
              router.push(
                `/${locale}/order-tracking/${createdOrder.orderNumber || createdOrder.id}?access=${createdOrder.paymentAccessToken}`,
              )
            }}
            orderNumber={createdOrder.orderNumber}
            paymentAccessToken={createdOrder.paymentAccessToken}
            totalVND={createdOrder.totalVND}
            paymentSettings={paymentSettings}
            onSuccess={(updated) => {
              if (updated) {
                setCreatedOrder(updated)
              }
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
        </div>
      }
    >
      <CheckoutContent />
    </Suspense>
  )
}
