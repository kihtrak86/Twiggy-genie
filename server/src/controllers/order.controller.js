import { cancelOrder, listUserOrders, placeOrder, previewOrder, trackOrder, } from '../services/order.service.js';
import { cancelOrderSchema, placeOrderSchema } from '../validators/order.validator.js';
export async function handlePreviewOrder(req, res, next) {
    try {
        const preview = await previewOrder(req.user);
        res.status(200).json(preview);
    }
    catch (err) {
        next(err);
    }
}
export async function handlePlaceOrder(req, res, next) {
    try {
        const input = placeOrderSchema.parse(req.body);
        const order = await placeOrder(req.user, input);
        res.status(201).json(order);
    }
    catch (err) {
        next(err);
    }
}
export async function handleListOrders(req, res, next) {
    try {
        const orders = await listUserOrders(req.user);
        res.status(200).json({ count: orders.length, orders });
    }
    catch (err) {
        next(err);
    }
}
export async function handleTrackOrder(req, res, next) {
    try {
        const order = await trackOrder(req.user, req.params.orderId);
        res.status(200).json(order);
    }
    catch (err) {
        next(err);
    }
}
export async function handleCancelOrder(req, res, next) {
    try {
        const input = cancelOrderSchema.parse(req.body ?? {});
        const order = await cancelOrder(req.user, req.params.orderId, input.reason);
        res.status(200).json(order);
    }
    catch (err) {
        next(err);
    }
}

const TERMINAL_ORDER_STATUSES = new Set(['DELIVERED', 'CANCELLED']);
export async function handleStreamOrderStatus(req, res, next) {
    let initial;
    try {
        initial = await trackOrder(req.user, req.params.orderId);
    }
    catch (err) {
        next(err);
        return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    const sendEvent = (event, payload) => {
        if (!res.writableEnded) {
            res.write(`event: ${event}\n`);
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
    };
    let lastStatus = initial.status;
    sendEvent('order_status', initial);
    if (TERMINAL_ORDER_STATUSES.has(initial.status)) {
        res.end();
        return;
    }
    let closed = false;
    const interval = setInterval(async () => {
        if (closed || res.writableEnded) {
            clearInterval(interval);
            return;
        }
        try {
            const latest = await trackOrder(req.user, req.params.orderId);
            if (latest.status !== lastStatus) {
                lastStatus = latest.status;
                sendEvent('order_status', latest);
            }
            if (TERMINAL_ORDER_STATUSES.has(latest.status)) {
                clearInterval(interval);
                res.end();
            }
        }
        catch {
            clearInterval(interval);
            if (!res.writableEnded)
                res.end();
        }
    }, 2000);
    req.on('close', () => {
        closed = true;
        clearInterval(interval);
    });
}
