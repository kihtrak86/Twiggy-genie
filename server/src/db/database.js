import mongoose from 'mongoose';
import { env } from '../config/env.js';
export async function connectDb(uri = env.MONGODB_URI) {
    if (mongoose.connection.readyState === 1) {
        return mongoose;
    }
    mongoose.set('strictQuery', true);
    await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 10000,
        maxPoolSize: 20,
        minPoolSize: 2,
        socketTimeoutMS: 45000,
    });
    return mongoose;
}
export async function disconnectDb() {
    if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
    }
}
export function isDbConnected() {
    return mongoose.connection.readyState === 1;
}
