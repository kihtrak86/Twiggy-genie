import mongoose, { Schema } from 'mongoose';
// --- Users ---
const userSchema = new Schema({
    _id: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password_hash: { type: String, required: true },
    name: { type: String, required: true },
    diet: {
        type: String,
        enum: ['veg', 'jain', 'eggetarian', 'nonveg'],
        default: 'nonveg',
        required: true,
    },
    allergens: { type: [String], default: [] },
    city: { type: String, required: true, default: 'Hyderabad' },
    default_budget: { type: Number, default: null },
    is_eval_user: { type: Boolean, default: false },
    expires_at: { type: Date, default: null, index: { expireAfterSeconds: 0 } },
}, { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: false });
// --- Addresses ---
const addressSchema = new Schema({
    _id: { type: String, required: true },
    user_id: { type: String, required: true, index: true },
    label: { type: String, required: true },
    address_line: { type: String, required: true },
    city: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    is_default: { type: Boolean, default: false },
    expires_at: { type: Date, default: null, index: { expireAfterSeconds: 0 } },
}, { timestamps: { createdAt: 'created_at', updatedAt: false }, versionKey: false });
// --- Restaurants (preserves R001..R120 as _id) ---
const restaurantSchema = new Schema({
    _id: { type: String, required: true },
    name: { type: String, required: true },
    city: { type: String, required: true, index: true },
    cuisine: { type: String, required: true, index: true },
    description: { type: String, default: '' },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    rating: { type: Number, required: true },
    open_hours: { type: String, required: true, default: '10:00-23:00' },
    is_open: { type: Boolean, required: true, index: true },
    price_band: { type: Number, required: true, min: 1, max: 4 },
}, { versionKey: false });
// --- Dishes (preserves D0001..D3000 as _id) ---
const dishSchema = new Schema({
    _id: { type: String, required: true },
    restaurant_id: { type: String, required: true, index: true },
    name: { type: String, required: true },
    veg_type: { type: String, enum: ['veg', 'egg', 'nonveg'], required: true, index: true },
    jain_friendly: { type: Boolean, required: true, index: true },
    spice_level: { type: Number, required: true, min: 0, max: 5 },
    allergens: { type: [String], default: [] },
    allergens_known: { type: Boolean, required: true, default: true },
    price: { type: Number, required: true, min: 0, index: true },
    prep_minutes: { type: Number, required: true, min: 0 },
    rating: { type: Number, required: true },
    is_available: { type: Boolean, required: true, default: true },
}, { versionKey: false });
// --- Carts (1 document per user) ---
const cartItemSubSchema = new Schema({
    dish_id: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
}, { _id: false });
const cartSchema = new Schema({
    _id: { type: String, required: true },
    user_id: { type: String, required: true, unique: true },
    restaurant_id: { type: String, default: null },
    version: { type: Number, required: true, default: 1 },
    items: { type: [cartItemSubSchema], default: [] },
}, { timestamps: { createdAt: false, updatedAt: 'updated_at' }, versionKey: false });
// --- Order Confirmations (atomic single-use CAS state machine) ---
const orderConfirmationSchema = new Schema({
    _id: { type: String, required: true },
    user_id: { type: String, required: true, index: true },
    restaurant_id: { type: String, required: true },
    cart_version: { type: Number, required: true },
    cart_snapshot: { type: Schema.Types.Mixed, required: true },
    subtotal: { type: Number, required: true },
    delivery_fee: { type: Number, required: true },
    taxes: { type: Number, required: true },
    total_amount: { type: Number, required: true },
    eta_minutes: { type: Number, required: true },
    requires_high_value_approval: { type: Boolean, required: true, default: false },
    created_at: { type: String, required: true },
    expires_at: { type: String, required: true },
    used_at: { type: String, default: null },
    status: {
        type: String,
        enum: ['PENDING', 'USED', 'EXPIRED', 'INVALIDATED'],
        default: 'PENDING',
        required: true,
    },
}, { versionKey: false });
// --- Orders ---
const orderItemSubSchema = new Schema({
    dish_id: { type: String, required: true },
    dish_name: { type: String, required: true },
    unit_price: { type: Number, required: true },
    quantity: { type: Number, required: true, min: 1 },
    line_total: { type: Number, required: true },
}, { _id: false });
const orderSchema = new Schema({
    _id: { type: String, required: true },
    user_id: { type: String, required: true, index: true },
    restaurant_id: { type: String, required: true },
    confirmation_id: { type: String, required: true, unique: true },
    address_snapshot: { type: Schema.Types.Mixed, required: true },
    status: {
        type: String,
        enum: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'],
        required: true,
    },
    items: { type: [orderItemSubSchema], default: [] },
    subtotal: { type: Number, required: true },
    delivery_fee: { type: Number, required: true },
    taxes: { type: Number, required: true },
    total_amount: { type: Number, required: true },
    eta_minutes: { type: Number, required: true },
    placed_at: { type: String, required: true },
    updated_at: { type: String, required: true },
    cancelled_at: { type: String, default: null },
    cancellation_reason: { type: String, default: null },
}, { versionKey: false });
// --- Conversations & Messages ---
const conversationSchema = new Schema({
    _id: { type: String, required: true },
    user_id: { type: String, required: true, index: true },
    title: { type: String, required: true },
}, { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: false });
const messageSchema = new Schema({
    _id: { type: String, required: true },
    conversation_id: { type: String, required: true, index: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    tool_traces: { type: [Schema.Types.Mixed], default: [] },
    preview_data: { type: Schema.Types.Mixed, default: null },
    order_data: { type: Schema.Types.Mixed, default: null },
    created_at: { type: String, required: true },
}, { versionKey: false, minimize: false });
export const UserModel = mongoose.models.User || mongoose.model('User', userSchema);
export const AddressModel = mongoose.models.Address || mongoose.model('Address', addressSchema);
export const RestaurantModel = mongoose.models.Restaurant || mongoose.model('Restaurant', restaurantSchema);
export const DishModel = mongoose.models.Dish || mongoose.model('Dish', dishSchema);
export const CartModel = mongoose.models.Cart || mongoose.model('Cart', cartSchema);
export const OrderConfirmationModel = mongoose.models.OrderConfirmation || mongoose.model('OrderConfirmation', orderConfirmationSchema);
export const OrderModel = mongoose.models.Order || mongoose.model('Order', orderSchema);
export const ConversationModel = mongoose.models.Conversation || mongoose.model('Conversation', conversationSchema);
export const MessageModel = mongoose.models.Message || mongoose.model('Message', messageSchema);
