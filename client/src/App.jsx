import React, { useCallback, useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { AuthScreen } from './components/AuthScreen';
import { HomePage } from './components/HomePage';
import { ChatPanel } from './components/ChatPanel';
import { LeftSidebar } from './components/LeftSidebar';
import { RightPanel } from './components/RightPanel';
import { api, streamChatMessage, streamOrderStatus } from './services/api';
const TOKEN_STORAGE_KEY = 'twiggy_genie_token';
export const App = () => {
    const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY));
    const [user, setUser] = useState(null);
    const [authLoading, setAuthLoading] = useState(Boolean(token));
    const [conversations, setConversations] = useState([]);
    const [activeConversationId, setActiveConversationId] = useState(null);
    const [messages, setMessages] = useState([]);
    const [cart, setCart] = useState(null);
    const [orders, setOrders] = useState([]);
    const [isStreaming, setIsStreaming] = useState(false);
    const [toastError, setToastError] = useState(null);
    const [authView, setAuthView] = useState(null);
    const showError = (msg) => {
        setToastError(msg);
        setTimeout(() => setToastError((cur) => (cur === msg ? null : cur)), 5000);
    };
    const refreshCartAndOrders = useCallback(async (authToken) => {
        const [cartRes, ordersRes] = await Promise.all([
            api.getCart(authToken),
            api.listOrders(authToken),
        ]);
        setCart(cartRes);
        setOrders(ordersRes.orders);
    }, []);
    const bootstrapSession = useCallback(async (authToken) => {
        try {
            const [{ user: profile }, { conversations: convs }] = await Promise.all([
                api.getProfile(authToken),
                api.listConversations(authToken),
            ]);
            setUser(profile);
            setConversations(convs);
            await refreshCartAndOrders(authToken);
            if (convs.length > 0) {
                setActiveConversationId(convs[0].id);
                const convDetail = await api.getConversation(authToken, convs[0].id);
                setMessages(convDetail.messages);
            }
            else {
                setActiveConversationId(null);
                setMessages([]);
            }
        }
        catch {
            localStorage.removeItem(TOKEN_STORAGE_KEY);
            setToken(null);
            setUser(null);
        }
        finally {
            setAuthLoading(false);
        }
    }, [refreshCartAndOrders]);
    useEffect(() => {
        if (token) {
            void bootstrapSession(token);
        }
        else {
            setAuthLoading(false);
        }
    }, [token, bootstrapSession]);
    const activeTrackedOrder = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
    const activeTrackedOrderId = activeTrackedOrder?.order_id ?? null;
    useEffect(() => {
        if (!token || !activeTrackedOrderId)
            return;
        const controller = new AbortController();
        let lastSeenStatus = null;
        void streamOrderStatus(token, activeTrackedOrderId, (updatedOrder) => {
            setOrders((prev) => [updatedOrder, ...prev.filter((o) => o.order_id !== updatedOrder.order_id)]);
            if (lastSeenStatus !== null && updatedOrder.status !== lastSeenStatus) {
                setMessages((prev) => [
                    ...prev,
                    {
                        id: `live-${updatedOrder.order_id}-${updatedOrder.status}-${Date.now()}`,
                        role: 'assistant',
                        content: `Live order update: Order ${updatedOrder.order_id} (${updatedOrder.restaurant.name}) is now ${updatedOrder.status.replace(/_/g, ' ')}.`,
                        tool_traces: [],
                        preview_data: null,
                        order_data: updatedOrder,
                        created_at: new Date().toISOString(),
                    },
                ]);
            }
            lastSeenStatus = updatedOrder.status;
        }, controller.signal);
        return () => controller.abort();
    }, [token, activeTrackedOrderId]);
    const handleAuthenticated = (newToken, newUser) => {
        localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
        setToken(newToken);
        setUser(newUser);
    };
    const handleLogout = () => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken(null);
        setUser(null);
        setConversations([]);
        setActiveConversationId(null);
        setMessages([]);
        setCart(null);
        setOrders([]);
    };
    const handleNewConversation = async () => {
        if (!token)
            return;
        const { conversation } = await api.createConversation(token);
        setConversations((prev) => [conversation, ...prev]);
        setActiveConversationId(conversation.id);
        setMessages([]);
    };
    const handleSelectConversation = async (convId) => {
        if (!token)
            return;
        setActiveConversationId(convId);
        const detail = await api.getConversation(token, convId);
        setMessages(detail.messages);
    };
    const handleDeleteConversation = async (convId) => {
        if (!token)
            return;
        await api.deleteConversation(token, convId);
        setConversations((prev) => prev.filter((c) => c.id !== convId));
        if (activeConversationId === convId) {
            setActiveConversationId(null);
            setMessages([]);
        }
    };
    const handleUpdateProfile = async (updates) => {
        if (!token)
            return;
        const { user: updated } = await api.updateProfile(token, updates);
        setUser(updated);
        await refreshCartAndOrders(token);
    };
    const handleSendMessage = async (text) => {
        if (!token || isStreaming)
            return;
        let convId = activeConversationId;
        if (!convId) {
            const { conversation } = await api.createConversation(token);
            setConversations((prev) => [conversation, ...prev]);
            convId = conversation.id;
            setActiveConversationId(convId);
        }
        const tempUserId = `u-${Date.now()}`;
        const tempAssistantId = `a-${Date.now()}`;
        const nowIso = new Date().toISOString();
        setMessages((prev) => [
            ...prev,
            {
                id: tempUserId,
                role: 'user',
                content: text,
                tool_traces: [],
                preview_data: null,
                order_data: null,
                created_at: nowIso,
            },
            {
                id: tempAssistantId,
                role: 'assistant',
                content: '',
                tool_traces: [],
                preview_data: null,
                order_data: null,
                created_at: nowIso,
                streaming: true,
            },
        ]);
        setIsStreaming(true);
        try {
            await streamChatMessage(token, convId, text, {
                onToolStart: (trace) => {
                    setMessages((prev) => prev.map((m) => m.id === tempAssistantId
                        ? {
                            ...m,
                            tool_traces: [...m.tool_traces, { ...trace, status: 'running' }],
                        }
                        : m));
                },
                onToolResult: (trace) => {
                    setMessages((prev) => prev.map((m) => m.id === tempAssistantId
                        ? {
                            ...m,
                            tool_traces: m.tool_traces.map((t) => (t.id === trace.id ? trace : t)),
                        }
                        : m));
                },
                onToken: (chunk) => {
                    setMessages((prev) => prev.map((m) => m.id === tempAssistantId ? { ...m, content: m.content + chunk } : m));
                },
                onCartUpdate: (updatedCart) => setCart(updatedCart),
                onPreview: (preview) => {
                    setMessages((prev) => prev.map((m) => m.id === tempAssistantId ? { ...m, preview_data: preview } : m));
                },
                onOrder: (order) => {
                    setMessages((prev) => prev.map((m) => m.id === tempAssistantId ? { ...m, order_data: order } : m));
                    setOrders((prev) => [order, ...prev.filter((o) => o.order_id !== order.order_id)]);
                },
                onDone: async () => {
                    setMessages((prev) => prev.map((m) => (m.id === tempAssistantId ? { ...m, streaming: false } : m)));
                    const { conversations: updatedConvs } = await api.listConversations(token);
                    setConversations(updatedConvs);
                    await refreshCartAndOrders(token);
                },
                onError: (err) => {
                    showError(err.message);
                    setMessages((prev) => prev.map((m) => m.id === tempAssistantId
                        ? {
                            ...m,
                            streaming: false,
                            content: m.content || `Error: ${err.message}`,
                        }
                        : m));
                },
            });
        }
        finally {
            setIsStreaming(false);
        }
    };
    const handleConfirmPreview = (preview) => {
        const approvalText = preview.requires_high_value_approval
            ? `Yes, I explicitly approve this high-value order of ₹${preview.pricing.total_amount.toFixed(2)} (above ₹2,000) and confirm placing order with confirmation ID ${preview.confirmation_id}.`
            : `Yes, I confirm. Please place the order using confirmation ID ${preview.confirmation_id}.`;
        void handleSendMessage(approvalText);
    };
    const handleUpdateQty = async (dishId, quantity) => {
        if (!token)
            return;
        try {
            const updated = quantity <= 0
                ? await api.removeCartItem(token, dishId)
                : await api.updateCartItem(token, dishId, quantity);
            setCart(updated);
        }
        catch (err) {
            showError(err instanceof Error ? err.message : 'Could not update cart');
        }
    };
    const handleClearCart = async () => {
        if (!token)
            return;
        const updated = await api.clearCart(token);
        setCart(updated);
    };
    const handleCancelOrder = async (orderId) => {
        if (!token)
            return;
        try {
            const updated = await api.cancelOrder(token, orderId, 'Cancelled from Genie UI');
            setOrders((prev) => prev.map((o) => (o.order_id === orderId ? updated : o)));
        }
        catch (err) {
            showError(err instanceof Error ? err.message : 'Could not cancel order');
        }
    };
    if (authLoading) {
        return (<div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Loading Twiggy Genie...
      </div>);
    }
    if (!token || !user) {
        if (authView) {
            return <AuthScreen initialMode={authView} onBack={() => setAuthView(null)} onAuthenticated={handleAuthenticated}/>;
        }
        return <HomePage onOpenAuth={(mode) => setAuthView(mode)} onAuthenticated={handleAuthenticated}/>;
    }
    return (<div className="h-screen w-screen overflow-hidden flex bg-slate-50 relative">
      {toastError && (<div className="fixed top-4 right-4 z-50 max-w-md rounded-xl bg-red-600 text-white px-4 py-2.5 text-xs font-medium shadow-lg">
          {toastError}
        </div>)}

      <LeftSidebar user={user} conversations={conversations} activeConversationId={activeConversationId} onSelectConversation={handleSelectConversation} onNewConversation={handleNewConversation} onDeleteConversation={handleDeleteConversation} onUpdateProfile={handleUpdateProfile} onLogout={handleLogout}/>

      <ChatPanel cart={cart} user={user} messages={messages} hasPastOrders={orders.some((o) => o.status !== 'CANCELLED')} isStreaming={isStreaming} onSendMessage={handleSendMessage} onConfirmPreview={handleConfirmPreview}/>

      <RightPanel cart={cart} orders={orders} onUpdateQty={handleUpdateQty} onClearCart={handleClearCart} onPreviewViaChat={() => void handleSendMessage('Please preview my current cart order.')} onRefreshOrders={() => refreshCartAndOrders(token)} onCancelOrder={handleCancelOrder} busy={isStreaming}/>
      
      <Analytics />
    </div>);
};
