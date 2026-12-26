import { CheckCircle2, Loader2, Mic, MicOff, Send, Sparkles, Volume2, VolumeX } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { OrderPreviewCard } from './OrderPreviewCard';
import { ToolTracePanel } from './ToolTracePanel';

function getTimeOfDayGreeting() {
    const hour = new Date().getHours();
    if (hour >= 6 && hour < 11)
        return { slot: 'breakfast', prompt: 'Recommend a quick breakfast spot in my city under ₹250' };
    if (hour >= 11 && hour < 16)
        return { slot: 'lunch', prompt: 'Suggest a popular lunch combo in my city under ₹350' };
    if (hour >= 16 && hour < 19)
        return { slot: 'evening snacks', prompt: 'Show me popular evening snacks or chaat under ₹200' };
    if (hour >= 19 && hour < 23)
        return { slot: 'dinner', prompt: 'Recommend a popular dinner spot in my city' };
    return { slot: 'late-night bite', prompt: 'What is open right now for a quick late-night meal?' };
}

export const ChatPanel = ({ user, cart, messages, hasPastOrders = false, isStreaming, onSendMessage, onConfirmPreview, }) => {
    const [input, setInput] = useState('');
    const [isListening, setIsListening] = useState(false);
    const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(false);
    const bottomRef = useRef(null);
    const recognitionRef = useRef(null);
    const lastSpokenIdRef = useRef(null);

    const speechRecognitionSupported = typeof window !== 'undefined' &&
        Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    const speechSynthesisSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

    const mealContext = useMemo(() => getTimeOfDayGreeting(), []);
    const suggestedPrompts = useMemo(() => {
        const list = [
            'Order spicy vegetarian food under ₹300 that arrives quickly',
            mealContext.prompt,
            'Bhai spicy veg biryani bhejo under ₹350, jaldi chahiye',
            hasPastOrders ? 'Order my usual from last time' : 'Find a Jain-friendly restaurant with high ratings',
        ];
        return list;
    }, [mealContext, hasPastOrders]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, isStreaming]);

    // Optional Speech-Out: read completed assistant replies aloud when enabled
    useEffect(() => {
        if (!voiceReplyEnabled || !speechSynthesisSupported || isStreaming)
            return;
        const latest = [...messages].reverse().find((m) => m.role === 'assistant' && !m.streaming && m.content);
        if (!latest || latest.id === lastSpokenIdRef.current)
            return;
        lastSpokenIdRef.current = latest.id;
        try {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(latest.content.slice(0, 400));
            utterance.lang = 'en-IN';
            window.speechSynthesis.speak(utterance);
        }
        catch {
            // ignore speech synthesis errors
        }
    }, [messages, isStreaming, voiceReplyEnabled, speechSynthesisSupported]);

    useEffect(() => () => {
        recognitionRef.current?.stop?.();
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }
    }, []);

    const toggleVoiceInput = () => {
        if (!speechRecognitionSupported || isStreaming)
            return;
        if (isListening) {
            recognitionRef.current?.stop?.();
            setIsListening(false);
            return;
        }
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        const recognition = new SpeechRec();
        recognition.lang = 'en-IN';
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;
        recognition.onresult = (event) => {
            const transcript = event.results?.[0]?.[0]?.transcript?.trim();
            if (transcript) {
                setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
            }
        };
        recognition.onerror = () => setIsListening(false);
        recognition.onend = () => setIsListening(false);
        recognitionRef.current = recognition;
        setIsListening(true);
        recognition.start();
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        const trimmed = input.trim();
        if (!trimmed || isStreaming)
            return;
        setInput('');
        onSendMessage(trimmed);
    };

    // Only the latest preview matching the current live cart version is actionable
    const latestPreviewMsgId = [...messages]
        .reverse()
        .find((m) => m.role === 'assistant' && m.preview_data)?.id;

    return (<main className="flex-1 flex flex-col h-full min-w-0 bg-slate-50">
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-5 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Genie Ordering Assistant</h2>
          <p className="text-xs text-slate-500">
            Powered by Gemini + Live MCP Tools · {user.city} · {user.diet.toUpperCase()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {speechSynthesisSupported && (<button type="button" onClick={() => {
                setVoiceReplyEnabled((v) => {
                    if (v)
                        window.speechSynthesis.cancel();
                    return !v;
                });
            }} title={voiceReplyEnabled ? 'Mute voice replies' : 'Read replies aloud'} className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border transition ${voiceReplyEnabled
                ? 'bg-brand-50 text-brand-700 border-brand-200'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'}`}>
              {voiceReplyEnabled ? <Volume2 className="w-3.5 h-3.5"/> : <VolumeX className="w-3.5 h-3.5"/>}
              <span className="hidden sm:inline">{voiceReplyEnabled ? 'Voice On' : 'Voice Off'}</span>
            </button>)}
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
            <span className="w-2 h-2 rounded-full bg-emerald-500"/>
            MCP Connected
          </span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-6">
        {messages.length === 0 ? (<div className="max-w-xl mx-auto mt-10 text-center">
            <div className="w-12 h-12 rounded-2xl bg-brand-100 text-brand-600 flex items-center justify-center mx-auto mb-4">
              <Sparkles className="w-6 h-6"/>
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">
              Craving {mealContext.slot} in {user.city}, {user.name.split(' ')[0]}?
            </h3>
            <p className="text-sm text-slate-500 mb-6">
              Ask in English, Hinglish, or by voice. I enforce your{' '}
              <span className="font-medium text-slate-700">{user.diet}</span> diet
              {user.allergens.length > 0 && (<>
                  {' '}
                  and block{' '}
                  <span className="font-medium text-red-700">{user.allergens.join(', ')}</span>
                </>)}
              , remember your usuals, stream live order updates, and always ask before placing an order.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
              {suggestedPrompts.map((prompt) => (<button key={prompt} type="button" onClick={() => onSendMessage(prompt)} className="rounded-xl border border-slate-200 bg-white hover:border-brand-300 hover:bg-brand-50/40 p-3.5 text-xs font-medium text-slate-700 transition shadow-sm">
                  {prompt}
                </button>))}
            </div>
          </div>) : (<div className="max-w-3xl mx-auto space-y-5">
            {messages.map((msg) => {
                const isStalePreview = Boolean(msg.preview_data) &&
                    (msg.id !== latestPreviewMsgId ||
                        !cart ||
                        cart.items.length === 0 ||
                        cart.version !== msg.preview_data.cart_version);
                return (<div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${msg.role === 'user'
                        ? 'bg-brand-500 text-white shadow-sm'
                        : 'bg-white border border-slate-200 text-slate-800 shadow-sm w-full'}`}>
                    {msg.role === 'assistant' && msg.tool_traces.length > 0 && (<ToolTracePanel traces={msg.tool_traces}/>)}

                    <div className="whitespace-pre-wrap leading-relaxed">
                      {msg.content || (msg.streaming ? 'Thinking...' : '')}
                      {msg.streaming && (<span className="inline-block w-1.5 h-4 ml-1 bg-brand-500 animate-pulse align-middle"/>)}
                    </div>

                    {msg.role === 'assistant' && msg.preview_data && !msg.order_data && (<OrderPreviewCard preview={msg.preview_data} disabled={isStreaming} isStale={isStalePreview} onConfirmOrder={onConfirmPreview}/>)}

                    {msg.role === 'assistant' && msg.order_data && (<div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
                        <div className="flex items-center gap-1.5 font-semibold text-sm mb-1">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600"/>
                          Order {msg.order_data.order_id} — {msg.order_data.status}
                        </div>
                        <div>
                          {msg.order_data.restaurant.name} · ₹
                          {msg.order_data.pricing.total_amount.toFixed(2)} · ETA ~
                          {msg.order_data.tracking.remaining_eta_minutes} min
                        </div>
                      </div>)}
                  </div>
                </div>);
            })}
            <div ref={bottomRef}/>
          </div>)}
      </div>

      <form onSubmit={handleSubmit} className="shrink-0 bg-white border-t border-slate-200 px-5 py-3.5">
        <div className="max-w-3xl mx-auto flex items-center gap-2">
          {speechRecognitionSupported && (<button type="button" onClick={toggleVoiceInput} disabled={isStreaming} title={isListening ? 'Stop listening' : 'Voice order (English / Hinglish)'} className={`inline-flex items-center justify-center rounded-xl border p-2.5 transition ${isListening
                ? 'bg-red-50 border-red-300 text-red-600 animate-pulse'
                : 'bg-slate-50 border-slate-300 text-slate-600 hover:bg-slate-100'}`}>
              {isListening ? <MicOff className="w-4 h-4"/> : <Mic className="w-4 h-4"/>}
            </button>)}
          <input type="text" value={input} onChange={(e) => setInput(e.target.value)} disabled={isStreaming} placeholder={isListening ? 'Listening... speak your order' : 'Ask Genie in English or Hinglish, or reorder your usual...'} className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm focus:border-brand-500 focus:outline-none disabled:bg-slate-50"/>
          <button type="submit" disabled={isStreaming || !input.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white px-4 py-2.5 text-sm font-medium transition shadow-sm">
            {isStreaming ? (<Loader2 className="w-4 h-4 animate-spin"/>) : (<Send className="w-4 h-4"/>)}
            Send
          </button>
        </div>
      </form>
    </main>);
};
