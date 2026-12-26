import { AlertTriangle, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import React from 'react';
export const OrderPreviewCard = ({ preview, disabled, isStale = false, onConfirmOrder, }) => {
    return (<div className={`mt-3 rounded-xl border p-4 text-sm ${isStale
            ? 'border-slate-200 bg-slate-50 opacity-75'
            : 'border-brand-200 bg-brand-50/40'}`}>
      <div className="flex items-center justify-between mb-2.5">
        <div>
          <div className={`flex items-center gap-1.5 font-semibold ${isStale ? 'text-slate-500' : 'text-brand-700'}`}>
            <ShieldCheck className="w-4 h-4"/>
            {isStale
            ? 'Order Preview — Superseded by Cart Update'
            : 'Order Preview — Explicit Confirmation Required'}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">
            {preview.restaurant.name} · {preview.restaurant.cuisine} · {preview.restaurant.city}
          </div>
        </div>
        <div className="flex items-center gap-1 text-xs font-medium text-slate-600 bg-white px-2.5 py-1 rounded-full border border-slate-200">
          <Clock className="w-3.5 h-3.5 text-brand-500"/>
          ~{preview.eta_minutes} min
        </div>
      </div>

      <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-100 mb-3">
        {preview.items.map((item) => (<div key={item.dish_id} className="flex items-center justify-between px-3 py-2 text-xs">
            <div>
              <span className="font-medium text-slate-800">{item.name}</span>
              <span className="text-slate-500 ml-1.5">
                × {item.quantity} (₹{item.unit_price})
              </span>
            </div>
            <span className="font-semibold text-slate-900">₹{item.line_total.toFixed(2)}</span>
          </div>))}
      </div>

      <div className="space-y-1 text-xs text-slate-600 mb-3 px-1">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>₹{preview.pricing.subtotal.toFixed(2)}</span>
        </div>
        <div className="flex justify-between">
          <span>Delivery Fee</span>
          <span>
            {preview.pricing.delivery_fee === 0
            ? 'FREE'
            : `₹${preview.pricing.delivery_fee.toFixed(2)}`}
          </span>
        </div>
        <div className="flex justify-between">
          <span>GST (5%)</span>
          <span>₹{preview.pricing.taxes.toFixed(2)}</span>
        </div>
        <div className="flex justify-between pt-1.5 border-t border-slate-200 text-sm font-bold text-slate-900">
          <span>Total</span>
          <span>₹{preview.pricing.total_amount.toFixed(2)}</span>
        </div>
      </div>

      {preview.requires_high_value_approval && !isStale && (<div className="mb-3 flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-300 p-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600"/>
          <span>{preview.high_value_warning}</span>
        </div>)}

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500">
          Deliver to: {preview.delivery_address.address_line}
        </span>
        <button type="button" disabled={disabled || isStale} onClick={() => onConfirmOrder(preview)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold px-3.5 py-2 transition shadow-sm">
          <CheckCircle2 className="w-4 h-4"/>
          {isStale
            ? 'Outdated Preview'
            : preview.requires_high_value_approval
                ? 'Approve High-Value Order & Place'
                : 'Confirm & Place Order'}
        </button>
      </div>
    </div>);
};
