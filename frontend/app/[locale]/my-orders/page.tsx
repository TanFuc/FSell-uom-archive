'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ChevronRight, ShoppingBag, QrCode } from 'lucide-react'
import { useLocale } from 'next-intl'
import { api } from '@/lib/api'
import { useCustomerStore } from '@/lib/customer-store'

export default function MyOrdersPage() {
  const locale = useLocale()
  const { isAuthenticated, openAuthModal } = useCustomerStore()
  const [orders, setOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [authRequired, setAuthRequired] = useState(false)

  useEffect(() => {
    if (!isAuthenticated) {
      setOrders([])
      setAuthRequired(true)
      setLoading(false)
      return
    }
    setLoading(true)
    setAuthRequired(false)
    api
      .getMyOrders()
      .then((data) => {
        setOrders(Array.isArray(data) ? data : [])
      })
      .catch((err: any) => {
        console.error(err)
        if (err?.response?.status === 401) {
          setAuthRequired(true)
        }
      })
      .finally(() => setLoading(false))
  }, [isAuthenticated])

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return { label: 'Chờ xác nhận', color: 'text-amber-700 bg-amber-50 border-amber-200' }
      case 'processing':
        return { label: 'Đang đóng gói', color: 'text-blue-700 bg-blue-50 border-blue-200' }
      case 'shipped':
        return { label: 'Đang giao hàng', color: 'text-[#8C7E6A] bg-[#8C7E6A]/10 border-[#8C7E6A]/30' }
      case 'delivered':
        return { label: 'Đã hoàn thành', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' }
      case 'cancelled':
        return { label: 'Đã hủy', color: 'text-red-700 bg-red-50 border-red-200' }
      default:
        return { label: status, color: 'text-stone-700 bg-stone-50 border-stone-200' }
    }
  }

  return (
    <div className="min-h-screen bg-white text-[#4A4238] font-sans pb-24 pt-24 sm:pt-28 lg:pt-32">
      <div className="max-w-2xl mx-auto px-4 sm:px-6">
        {/* Navigation Breadcrumb */}
        <div className="mb-6">
          <Link
            href="/shop"
            className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em] font-light text-stone-500 hover:text-[#4A4238] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Tiếp tục mua sắm</span>
          </Link>
        </div>

        {/* Page Header */}
        <div className="mb-8 pb-6 border-b border-stone-200 flex flex-wrap items-end justify-between gap-3">
          <div>
            <span className="text-[10px] uppercase tracking-[0.25em] text-[#8C7E6A] font-thin block mb-1.5 font-serif">
              Tài khoản của bạn
            </span>
            <h1 className="text-2xl sm:text-3xl font-serif font-light tracking-tight text-[#4A4238]">
              Đơn hàng của tôi
            </h1>
            <p className="text-xs text-stone-500 mt-1 font-thin">
              Theo dõi trạng thái đóng gói và hành trình giao nhận đồ gốm của bạn
            </p>
          </div>
          {orders.length > 0 && (
            <span className="text-xs font-mono font-thin text-[#8C7E6A] uppercase tracking-wider">
              {orders.length} đơn hàng
            </span>
          )}
        </div>

        {/* Orders List Container */}
        <div className="space-y-4">
        {loading ? (
          <div className="min-h-[50vh] flex flex-col items-center justify-center">
            <div className="w-8 h-8 border-2 border-[#8C7E6A] border-t-transparent rounded-full animate-spin mb-3" />
            <p className="text-xs uppercase tracking-[0.2em] text-[#8C7E6A] font-thin">Đang tải danh sách đơn...</p>
          </div>
        ) : authRequired ? (
          <div className="min-h-[50vh] bg-white border border-stone-200 p-8 text-center flex flex-col items-center justify-center shadow-sm">
            <ShoppingBag className="w-12 h-12 text-[#8C7E6A] stroke-[1.2] mb-3 opacity-60" />
            <h3 className="font-serif text-base uppercase tracking-wider mb-1 font-light">
              Vui lòng đăng nhập để xem lịch sử đơn hàng
            </h3>
            <p className="text-xs text-stone-500 mb-5 font-thin">
              Phiên đăng nhập của bạn đã hết hạn hoặc chưa đăng nhập.
            </p>
            <button
              type="button"
              onClick={() => openAuthModal('Vui lòng đăng nhập để xem danh sách đơn hàng của bạn')}
              className="btn text-xs tracking-[0.2em] uppercase px-6 py-2.5 bg-[#4A4238] text-white hover:bg-[#8C7E6A] transition-colors font-light"
            >
              Đăng nhập ngay
            </button>
          </div>
        ) : orders.length === 0 ? (
          <div className="min-h-[50vh] bg-white border border-stone-200 p-8 text-center flex flex-col items-center justify-center shadow-sm">
            <ShoppingBag className="w-12 h-12 text-[#8C7E6A] stroke-[1.2] mb-3 opacity-60" />
            <h3 className="font-serif text-base uppercase tracking-wider mb-1 font-light">Chưa có đơn hàng nào</h3>
            <p className="text-xs text-stone-500 mb-5 font-thin">Bạn chưa thực hiện đơn đặt hàng nào gần đây.</p>
            <Link
              href="/shop"
              className="btn text-xs tracking-[0.2em] uppercase px-6 py-2.5 bg-[#4A4238] text-white hover:bg-[#8C7E6A] transition-colors font-light"
            >
              Xem bộ sưu tập
            </Link>
          </div>
        ) : (
          orders.map((order) => {
            const badge = getStatusBadge(order.status)
            return (
              <Link
                key={order.id}
                href={`/${locale}/order-tracking/${order.orderNumber || order.id}?access=${order.paymentAccessToken}`}
                className="block bg-white border border-stone-200 p-4 sm:p-5 shadow-[0_4px_16px_rgba(74,66,56,0.03)] hover:border-[#8C7E6A]/50 transition-all duration-300"
              >
                <div className="flex items-center justify-between pb-3 border-b border-stone-200 mb-3">
                  <div>
                    <span className="font-mono text-xs font-medium tracking-tight text-[#4A4238]">
                      #{order.orderNumber}
                    </span>
                    <span className="text-[11px] text-stone-400 block sm:inline sm:ml-2 font-mono font-thin">
                      {new Date(order.createdAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      {new Date(order.createdAt).toLocaleDateString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {order.paymentMethod === 'bank_transfer' && (
                      <span
                        className={`px-2 py-0.5 text-[9px] uppercase tracking-wider font-medium border ${
                          order.paymentStatus === 'paid'
                            ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                            : order.paymentProofUrl
                            ? 'text-amber-800 bg-amber-50 border-amber-200'
                            : 'text-red-700 bg-red-50 border-red-200 font-semibold'
                        }`}
                      >
                        {order.paymentStatus === 'paid'
                          ? 'Đã thanh toán'
                          : order.paymentProofUrl
                          ? 'Đã gửi biên lai'
                          : 'Chưa chuyển khoản'}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 text-[10px] uppercase tracking-wider font-medium border ${badge.color}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs text-stone-600">
                  <p className="line-clamp-1 font-sans font-medium text-[#4A4238]">
                    {order.items?.map((i: any) => `${i.productTitle} (x${i.quantity})`).join(', ')}
                  </p>
                  <div className="flex justify-between items-center pt-2">
                    <span className="text-[11px] text-stone-400 font-thin">
                      Tổng số {order.items?.length || 0} sản phẩm
                    </span>
                    <span className="font-sans text-sm sm:text-base font-bold text-[#8C7E6A]">
                      {Number(order.totalVND).toLocaleString('vi-VN')} ₫
                    </span>
                  </div>
                </div>

                {/* Alert nếu chưa chuyển khoản hoặc chưa gửi ảnh bill */}
                {order.paymentMethod === 'bank_transfer' && order.paymentStatus !== 'paid' && (
                  <div className="mt-3 p-2.5 bg-amber-50/90 border border-amber-200/90 text-amber-900 flex items-center justify-between gap-2 transition-colors">
                    <div className="flex items-center gap-2 min-w-0">
                      <QrCode className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span className="text-[11px] font-medium truncate">
                        {order.paymentProofUrl
                          ? 'Đã gửi biên nhận • Shop đang đối soát'
                          : order.transferClaimedAt
                          ? 'Đã bấm chuyển khoản • Cần bổ sung ảnh bill'
                          : 'Chưa chuyển khoản • Nhấn để quét mã QR & tải bill'}
                      </span>
                    </div>
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-amber-800 shrink-0 underline underline-offset-2">
                      {order.paymentProofUrl ? 'Xem đơn →' : 'Thanh toán ngay →'}
                    </span>
                  </div>
                )}

                <div className="mt-3 pt-2.5 border-t border-stone-200 flex items-center justify-between text-[11px] text-[#8C7E6A] font-light uppercase tracking-wider">
                  <span>Xem chi tiết & Tracking</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </div>
              </Link>
            )
          })
        )}
        </div>
      </div>
    </div>
  )
}
