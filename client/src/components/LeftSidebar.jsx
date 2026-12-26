import { LogOut, MessageSquare, Plus, Settings, ShieldCheck, Trash2, UtensilsCrossed, } from 'lucide-react';
import React, { useState } from 'react';
import { ALLERGENS, CITIES } from '../types/api';
export const LeftSidebar = ({ user, conversations, activeConversationId, onSelectConversation, onNewConversation, onDeleteConversation, onUpdateProfile, onLogout, }) => {
    const [editingProfile, setEditingProfile] = useState(false);
    const [diet, setDiet] = useState(user.diet);
    const [city, setCity] = useState(user.city);
    const [allergens, setAllergens] = useState(user.allergens);
    const [budget, setBudget] = useState(user.default_budget ? String(user.default_budget) : '');
    const [saving, setSaving] = useState(false);
    const toggleAllergen = (a) => {
        setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
    };
    const handleSave = async () => {
        setSaving(true);
        try {
            const parsedBudget = budget.trim() ? Number(budget) : null;
            await onUpdateProfile({
                diet,
                allergens,
                city,
                default_budget: parsedBudget && parsedBudget > 0 ? parsedBudget : null,
            });
            setEditingProfile(false);
        }
        finally {
            setSaving(false);
        }
    };
    return (<aside className="w-72 shrink-0 bg-white border-r border-slate-200 flex flex-col h-full">
      <div className="p-4 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-brand-500 text-white flex items-center justify-center">
            <UtensilsCrossed className="w-5 h-5"/>
          </div>
          <div>
            <h1 className="font-bold text-slate-900 leading-tight">Twiggy Genie</h1>
            <p className="text-[11px] text-slate-500">MCP AI Ordering</p>
          </div>
        </div>
      </div>

      <div className="p-3">
        <button type="button" onClick={onNewConversation} className="w-full flex items-center justify-center gap-2 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-sm font-medium py-2 transition shadow-sm">
          <Plus className="w-4 h-4"/>
          New Order Chat
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 space-y-1">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
          Conversations
        </div>
        {conversations.length === 0 ? (<p className="text-xs text-slate-400 px-2 py-2">No conversations yet.</p>) : (conversations.map((conv) => {
            const active = conv.id === activeConversationId;
            return (<div key={conv.id} onClick={() => onSelectConversation(conv.id)} className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-sm cursor-pointer transition ${active
                    ? 'bg-brand-50 text-brand-700 font-medium'
                    : 'text-slate-700 hover:bg-slate-100'}`}>
                <div className="flex items-center gap-2 min-w-0">
                  <MessageSquare className="w-4 h-4 shrink-0 opacity-70"/>
                  <span className="truncate">{conv.title}</span>
                </div>
                <button type="button" onClick={(e) => {
                    e.stopPropagation();
                    onDeleteConversation(conv.id);
                }} className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-600 transition" title="Delete conversation">
                  <Trash2 className="w-3.5 h-3.5"/>
                </button>
              </div>);
        }))}
      </div>

      <div className="p-3 border-t border-slate-200 bg-slate-50/70">
        <div className="flex items-center justify-between mb-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">{user.name}</div>
            <div className="text-xs text-slate-500 truncate">{user.city}</div>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => {
            setDiet(user.diet);
            setCity(user.city);
            setAllergens(user.allergens);
            setBudget(user.default_budget ? String(user.default_budget) : '');
            setEditingProfile((v) => !v);
        }} className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition" title="Dietary & Profile Settings">
              <Settings className="w-4 h-4"/>
            </button>
            <button type="button" onClick={onLogout} className="p-1.5 rounded-md text-slate-500 hover:bg-red-100 hover:text-red-600 transition" title="Sign Out">
              <LogOut className="w-4 h-4"/>
            </button>
          </div>
        </div>

        {!editingProfile ? (<div className="space-y-1.5 text-xs">
            <div className="flex items-center gap-1.5 text-emerald-700 font-medium">
              <ShieldCheck className="w-3.5 h-3.5"/>
              <span>Diet: {user.diet.toUpperCase()}</span>
              {user.default_budget && (<span className="text-slate-500">· Budget ≤ ₹{user.default_budget}</span>)}
            </div>
            <div className="text-slate-600">
              Allergens:{' '}
              {user.allergens.length > 0 ? (<span className="font-medium text-red-700">{user.allergens.join(', ')}</span>) : (<span className="text-slate-400">None</span>)}
            </div>
          </div>) : (<div className="space-y-2.5 pt-2 border-t border-slate-200 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <select value={city} onChange={(e) => setCity(e.target.value)} className="rounded border border-slate-300 px-2 py-1 bg-white">
                {CITIES.map((c) => (<option key={c} value={c}>
                    {c}
                  </option>))}
              </select>
              <select value={diet} onChange={(e) => setDiet(e.target.value)} className="rounded border border-slate-300 px-2 py-1 bg-white">
                <option value="veg">Veg</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
            <input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Budget limit (₹, blank = none)" className="w-full rounded border border-slate-300 px-2 py-1 bg-white"/>
            <div className="flex flex-wrap gap-1">
              {ALLERGENS.map((a) => (<button key={a} type="button" onClick={() => toggleAllergen(a)} className={`px-2 py-0.5 rounded-full border ${allergens.includes(a)
                    ? 'bg-red-50 border-red-300 text-red-700 font-medium'
                    : 'bg-white border-slate-200 text-slate-600'}`}>
                  {a}
                </button>))}
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={saving} onClick={handleSave} className="flex-1 rounded bg-brand-500 text-white py-1 font-medium hover:bg-brand-600">
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button type="button" onClick={() => setEditingProfile(false)} className="px-2.5 rounded border border-slate-300 text-slate-600">
                Cancel
              </button>
            </div>
          </div>)}
      </div>
    </aside>);
};
