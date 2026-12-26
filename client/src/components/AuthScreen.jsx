import { ArrowLeft, Sparkles, UtensilsCrossed } from 'lucide-react';
import React, { useState } from 'react';
import { api } from '../services/api';
import { ALLERGENS, CITIES } from '../types/api';
export const AuthScreen = ({ onAuthenticated, initialMode = 'signup', onBack }) => {
    const [mode, setMode] = useState(initialMode);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [name, setName] = useState('');
    const [city, setCity] = useState('Hyderabad');
    const [diet, setDiet] = useState('veg');
    const [allergens, setAllergens] = useState([]);
    const [budget, setBudget] = useState('500');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const toggleAllergen = (a) => {
        setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
    };
    const handleSubmit = async (e) => {
        e.preventDefault();
        setError(null);
        setLoading(true);
        try {
            if (mode === 'login') {
                const res = await api.login({ email, password });
                onAuthenticated(res.token, res.user);
            }
            else {
                const parsedBudget = budget.trim() ? Number(budget) : null;
                const res = await api.signup({
                    email,
                    password,
                    name: name.trim() || 'Foodie',
                    city,
                    diet,
                    allergens,
                    default_budget: parsedBudget && parsedBudget > 0 ? parsedBudget : null,
                });
                onAuthenticated(res.token, res.user);
            }
        }
        catch (err) {
            setError(err instanceof Error ? err.message : 'Authentication failed');
        }
        finally {
            setLoading(false);
        }
    };
    const handleQuickDemo = async () => {
        setError(null);
        setLoading(true);
        try {
            const parsedBudget = budget.trim() ? Number(budget) : undefined;
            const { token } = await api.quickDemoToken({
                diet,
                allergens,
                city,
                ...(parsedBudget && parsedBudget > 0 ? { budget: parsedBudget } : {}),
            });
            const { user } = await api.getProfile(token);
            onAuthenticated(token, user);
        }
        catch (err) {
            setError(err instanceof Error ? err.message : 'Could not create demo session');
        }
        finally {
            setLoading(false);
        }
    };
    return (<div className="min-h-screen bg-gradient-to-br from-orange-50 via-white to-amber-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-lg border border-slate-200 p-7">
        {onBack && (<button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 mb-4 transition">
            <ArrowLeft className="w-3.5 h-3.5"/>
            Back to Home
          </button>)}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl bg-brand-500 text-white flex items-center justify-center shadow-sm">
            <UtensilsCrossed className="w-6 h-6"/>
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Twiggy Genie</h1>
            <p className="text-xs text-slate-500">AI food ordering over Model Context Protocol</p>
          </div>
        </div>

        <div className="flex rounded-lg bg-slate-100 p-1 mb-5">
          <button type="button" onClick={() => {
            setMode('signup');
            setError(null);
        }} className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${mode === 'signup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
            Create Account
          </button>
          <button type="button" onClick={() => {
            setMode('login');
            setError(null);
        }} className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
            Sign In
          </button>
        </div>

        {error && (<div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>)}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (<div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Karthik" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"/>
            </div>)}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"/>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
            <input type="password" required minLength={mode === 'signup' ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={mode === 'signup' ? 'Min 8 characters' : 'Your password'} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"/>
          </div>

          {mode === 'signup' && (<>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-brand-500 focus:outline-none">
                    {CITIES.map((c) => (<option key={c} value={c}>
                        {c}
                      </option>))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Diet</label>
                  <select value={diet} onChange={(e) => setDiet(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-brand-500 focus:outline-none">
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Budget (₹, optional)
                </label>
                <input type="number" min={50} max={50000} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="e.g. 500" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"/>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Allergens to strictly block
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (<button key={a} type="button" onClick={() => toggleAllergen(a)} className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${active
                        ? 'bg-red-50 border-red-300 text-red-700'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}`}>
                        {a.replace('_', ' ')}
                      </button>);
            })}
                </div>
              </div>
            </>)}

          <button type="submit" disabled={loading} className="w-full rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-medium py-2.5 text-sm transition shadow-sm">
            {loading ? 'Please wait...' : mode === 'signup' ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        <div className="mt-4 pt-4 border-t border-slate-200">
          <button type="button" disabled={loading} onClick={handleQuickDemo} className="w-full flex items-center justify-center gap-2 rounded-lg border border-brand-200 bg-brand-50 hover:bg-brand-100 text-brand-700 font-medium py-2 text-sm transition">
            <Sparkles className="w-4 h-4"/>
            Quick Instant Session ({city}, {diet})
          </button>
        </div>
      </div>
    </div>);
};
