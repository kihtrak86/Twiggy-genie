import { ArrowRight, Check, Copy, Lock, Server, ShieldCheck, Sparkles, Terminal, UtensilsCrossed } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api } from '../services/api';

const MCP_TOOLS = [
    {
        name: 'search_restaurants',
        kind: 'read-only',
        desc: 'Filter 120 restaurants by city, cuisine, diet, allergens, rating, spice level, and ETA.',
    },
    {
        name: 'get_menu',
        kind: 'read-only',
        desc: 'Inspect full menus with prices, dietary tags, allergen flags, and safety annotations.',
    },
    {
        name: 'add_to_cart',
        kind: 'mutating',
        desc: 'Add or replace cart items with server-side allergen, diet, closed-store, and budget checks.',
    },
    {
        name: 'view_cart',
        kind: 'read-only',
        desc: 'Fetch current cart items, delivery fee, 5% GST, final total, ETA, and guardrail status.',
    },
    {
        name: 'preview_order',
        kind: 'mutating',
        desc: 'Validate cart and issue a single-use, time-limited confirmation_id before placement.',
    },
    {
        name: 'place_order',
        kind: 'mutating',
        desc: 'Atomically place an order using confirmation_id with explicit >₹2,000 re-approval.',
    },
    {
        name: 'track_order',
        kind: 'read-only',
        desc: 'Track deterministic order progress from PLACED through DELIVERED with live ETA.',
    },
    {
        name: 'cancel_order',
        kind: 'destructive',
        desc: 'Cancel an owned order atomically while still in PLACED or ACCEPTED status.',
    },
];

const KIND_STYLES = {
    'read-only': 'bg-slate-100 text-slate-600 border-slate-200',
    mutating: 'bg-brand-50 text-brand-700 border-brand-200',
    destructive: 'bg-red-50 text-red-700 border-red-200',
};

export const HomePage = ({ onOpenAuth, onAuthenticated }) => {
    const [copied, setCopied] = useState(false);
    const [healthOk, setHealthOk] = useState(null);
    const [demoLoading, setDemoLoading] = useState(false);
    const [demoError, setDemoError] = useState(null);

    const apiBase = import.meta.env.VITE_API_URL?.replace(/\/$/, '') || window.location.origin;
    const mcpEndpoint = `${apiBase}/mcp`;

    const clientSnippet = JSON.stringify({
        mcpServers: {
            'twiggy-genie': {
                url: mcpEndpoint,
                headers: {
                    Authorization: 'Bearer <YOUR_JWT_TOKEN>',
                },
            },
        },
    }, null, 2);

    useEffect(() => {
        let active = true;
        fetch(`${apiBase}/health`)
            .then((r) => (active ? setHealthOk(r.ok) : undefined))
            .catch(() => (active ? setHealthOk(false) : undefined));
        return () => {
            active = false;
        };
    }, [apiBase]);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(clientSnippet);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
        catch {
            // Clipboard unavailable in insecure context
        }
    };

    const handleInstantDemo = async () => {
        setDemoError(null);
        setDemoLoading(true);
        try {
            const { token } = await api.quickDemoToken({
                city: 'Hyderabad',
                diet: 'veg',
                allergens: [],
                budget: 500,
            });
            const { user } = await api.getProfile(token);
            onAuthenticated(token, user);
        }
        catch (err) {
            setDemoError(err instanceof Error ? err.message : 'Could not start demo session');
        }
        finally {
            setDemoLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-gradient-to-br from-orange-50 via-white to-amber-50 text-slate-900 flex flex-col">
            {/* Top Nav */}
            <header className="sticky top-0 z-20 bg-white/85 backdrop-blur border-b border-slate-200">
                <div className="max-w-5xl mx-auto px-5 h-16 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-brand-500 text-white flex items-center justify-center shadow-sm">
                            <UtensilsCrossed className="w-5 h-5" />
                        </div>
                        <div className="leading-tight">
                            <div className="text-base font-bold text-slate-900">Twiggy Genie</div>
                            <div className="text-[11px] text-slate-500">MCP Food Ordering Server</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                        <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
                            <span className={`w-2 h-2 rounded-full ${healthOk === false ? 'bg-red-500' : 'bg-emerald-500'}`} />
                            {healthOk === false ? 'Server Offline' : 'MCP Online'}
                        </span>
                        <button
                            type="button"
                            onClick={() => onOpenAuth('login')}
                            className="px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition"
                        >
                            Sign In
                        </button>
                        <button
                            type="button"
                            onClick={() => onOpenAuth('signup')}
                            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium rounded-lg bg-brand-500 hover:bg-brand-600 text-white shadow-sm transition"
                        >
                            Launch Genie
                            <ArrowRight className="w-4 h-4" />
                        </button>
                    </div>
                </div>
            </header>

            <main className="flex-1 max-w-5xl w-full mx-auto px-5 py-10 space-y-10">
                {/* Hero */}
                <section className="text-center max-w-2xl mx-auto space-y-4">
                    <div className="inline-flex items-center gap-2 rounded-full bg-brand-50 border border-brand-200 px-3 py-1 text-xs font-medium text-brand-700">
                        <Server className="w-3.5 h-3.5" />
                        Streamable HTTP MCP · 8 Standard Tools
                    </div>
                    <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                        Order food from any AI assistant over MCP
                    </h1>
                    <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                        Connect Claude, Cursor, MCP Inspector, or our built-in Genie assistant to the same
                        authenticated food-ordering server with backend-enforced allergen, dietary, budget,
                        and single-use order confirmation guardrails.
                    </p>

                    {demoError && (
                        <div className="max-w-md mx-auto rounded-lg bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-700">
                            {demoError}
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                        <button
                            type="button"
                            onClick={() => onOpenAuth('signup')}
                            className="inline-flex items-center gap-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium px-5 py-2.5 text-sm shadow-sm transition"
                        >
                            Open Genie Chat
                            <ArrowRight className="w-4 h-4" />
                        </button>
                        <button
                            type="button"
                            disabled={demoLoading}
                            onClick={handleInstantDemo}
                            className="inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 hover:bg-brand-100 disabled:opacity-60 text-brand-700 font-medium px-5 py-2.5 text-sm transition"
                        >
                            <Sparkles className="w-4 h-4" />
                            {demoLoading ? 'Starting Session...' : 'Try Instant Demo'}
                        </button>
                    </div>
                </section>

                {/* MCP Endpoint & Config Card */}
                <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-600 flex items-center justify-center border border-brand-200">
                                <Terminal className="w-4 h-4" />
                            </div>
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900">Connect an External MCP Client</h2>
                                <p className="text-xs text-slate-500">Stateless Streamable HTTP transport with per-user Bearer JWT authentication</p>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 font-mono">POST /mcp</span>
                            <span className="px-2.5 py-1 rounded-md bg-brand-50 text-brand-700 border border-brand-200 font-medium">Bearer JWT</span>
                        </div>
                    </div>

                    <div className="relative rounded-xl bg-slate-50 border border-slate-200 p-4">
                        <button
                            type="button"
                            onClick={handleCopy}
                            className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 transition"
                        >
                            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                            {copied ? 'Copied' : 'Copy'}
                        </button>
                        <pre className="text-xs font-mono text-slate-700 overflow-x-auto pr-20">{clientSnippet}</pre>
                    </div>
                </section>

                {/* 8 MCP Tools */}
                <section className="space-y-4">
                    <div className="flex items-baseline justify-between">
                        <div>
                            <h2 className="text-base font-semibold text-slate-900">Exposed MCP Tools</h2>
                            <p className="text-xs text-slate-500">Identical 8 tools shared across external MCP clients and the built-in Genie assistant</p>
                        </div>
                        <span className="text-xs font-medium text-slate-500">8 tools</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        {MCP_TOOLS.map((tool) => (
                            <div
                                key={tool.name}
                                className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm hover:border-brand-200 transition"
                            >
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <code className="text-sm font-semibold text-slate-900 font-mono">{tool.name}</code>
                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${KIND_STYLES[tool.kind]}`}>
                                        {tool.kind}
                                    </span>
                                </div>
                                <p className="text-xs text-slate-600 leading-relaxed">{tool.desc}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Safety & Architecture Strip */}
                <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                            <ShieldCheck className="w-4 h-4 text-brand-500" />
                            Dietary & Allergen Safety
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                            Strict Jain, Veg, Eggetarian, and allergen alias checks enforced on the backend before any cart write or checkout.
                        </p>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                            <Lock className="w-4 h-4 text-brand-500" />
                            Single-Use Confirmation
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                            Every order requires a time-limited, version-bound confirmation ID with atomic replay protection and &gt;₹2,000 re-approval.
                        </p>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                            <Server className="w-4 h-4 text-brand-500" />
                            Per-User Isolation
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                            HS256 Bearer JWTs scope every cart, order, address, and conversation strictly to the authenticated user.
                        </p>
                    </div>
                </section>
            </main>

            <footer className="border-t border-slate-200 bg-white/70">
                <div className="max-w-5xl mx-auto px-5 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>Twiggy Genie · Model Context Protocol Server</span>
                    <span>120 Restaurants · 3,000 Dishes · 6 Cities</span>
                </div>
            </footer>
        </div>
    );
};
