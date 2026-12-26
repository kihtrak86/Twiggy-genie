import { Clock, Minus, Package, Plus, RefreshCw, ShoppingBag, Trash2, XCircle, } from 'lucide-react';
import React from 'react';
const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const RightPanel = ({ cart, orders, onUpdateQty, onClearCart, onPreviewViaChat, onRefreshOrders, onCancelOrder, busy, }) => {
    return (<aside className="w-80 xl:w-96 shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-y-auto">
      {/* LIVE CART */}
      <section className="p-4 border-b border-slate-200">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <ShoppingBag className="w-4 h-4 text-brand-500"/>
            Live Cart
            {cart && cart.item_count > 0 && (<span className="bg-brand-100 text-brand-700 text-xs font-bold px-2 py-0.5 rounded-full">
                {cart.item_count}
              </span>)}
          </div>
          {cart && cart.items.length > 0 && (<button type="button" onClick={onClearCart} className="text-xs text-slate-400 hover:text-red-600 transition">
              Clear
            </button>)}
        </div>

        {!cart || cart.items.length === 0 ? (<div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center text-xs text-slate-500">
            Your cart is empty. Tell Genie what you want to eat!
          </div>) : (<div className="space-y-3">
            {cart.restaurant && (<div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                <div className="font-semibold text-slate-900">{cart.restaurant.name}</div>
                <div className="text-slate-500 flex items-center justify-between mt-0.5">
                  <span>
                    {cart.restaurant.cuisine} · {cart.restaurant.city}
                  </span>
                  {cart.delivery_eta && (<span className="inline-flex items-center gap-1 text-brand-600 font-medium">
                      <Clock className="w-3 h-3"/>
                      {cart.delivery_eta.eta_minutes}m
                    </span>)}
                </div>
              </div>)}

            <div className="space-y-2">
              {cart.items.map((item) => (<div key={item.dish_id} className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 truncate">{item.name}</div>
                    <div className="text-slate-500">₹{item.unit_price} each</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button type="button" onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)} className="w-6 h-6 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-100" title={item.quantity === 1 ? 'Remove item' : 'Decrease quantity'}>
                      {item.quantity === 1 ? (<Trash2 className="w-3 h-3 text-red-500"/>) : (<Minus className="w-3 h-3"/>)}
                    </button>
                    <span className="w-5 text-center font-semibold">{item.quantity}</span>
                    <button type="button" onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)} className="w-6 h-6 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-100" title="Increase quantity">
                      <Plus className="w-3 h-3"/>
                    </button>
                    <span className="w-14 text-right font-semibold text-slate-900">
                      ₹{item.line_total.toFixed(0)}
                    </span>
                  </div>
                </div>))}
            </div>

            <div className="space-y-1 text-xs text-slate-600 pt-1">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>₹{cart.pricing.subtotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery</span>
                <span>
                  {cart.pricing.delivery_fee === 0
                ? 'FREE'
                : `₹${cart.pricing.delivery_fee.toFixed(2)}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span>GST (5%)</span>
                <span>₹{cart.pricing.taxes.toFixed(2)}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-slate-200 text-sm font-bold text-slate-900">
                <span>Total</span>
                <span>₹{cart.pricing.total_amount.toFixed(2)}</span>
              </div>
            </div>

            <button type="button" disabled={busy} onClick={onPreviewViaChat} className="w-full rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-semibold py-2 transition">
              Preview Order in Chat
            </button>
          </div>)}
      </section>

      {/* LIVE ORDER TRACKER */}
      <section className="p-4 flex-1">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <Package className="w-4 h-4 text-brand-500"/>
            Live Orders ({orders.length})
          </div>
          <button type="button" onClick={onRefreshOrders} className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition" title="Refresh live status">
            <RefreshCw className="w-3.5 h-3.5"/>
          </button>
        </div>

        {orders.length === 0 ? (<div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
            No orders placed yet.
          </div>) : (<div className="space-y-3">
            {orders.map((ord) => {
                const stageIdx = STAGES.indexOf(ord.status);
                return (<div key={ord.order_id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">{ord.order_id}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ord.status === 'CANCELLED'
                        ? 'bg-red-100 text-red-700'
                        : ord.status === 'DELIVERED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-brand-100 text-brand-700'}`}>
                      {ord.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    {ord.restaurant.name} · ₹{ord.pricing.total_amount.toFixed(2)}
                  </div>
                  {ord.status !== 'CANCELLED' && (<div className="grid grid-cols-5 gap-1 pt-1">
                      {STAGES.map((st, idx) => (<div key={st} className={`h-1.5 rounded-full ${idx <= stageIdx ? 'bg-emerald-500' : 'bg-slate-200'}`} title={st}/>))}
                    </div>)}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500">
                      {ord.status === 'DELIVERED'
                        ? 'Delivered'
                        : ord.status === 'CANCELLED'
                            ? ord.cancellation_reason ?? 'Cancelled'
                            : `ETA ~${ord.tracking.remaining_eta_minutes} min`}
                    </span>
                    {ord.tracking.cancellable && (<button type="button" onClick={() => onCancelOrder(ord.order_id)} className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-medium">
                        <XCircle className="w-3.5 h-3.5"/>
                        Cancel
                      </button>)}
                  </div>
                </div>);
            })}
          </div>)}
      </section>
    </aside>);
};
