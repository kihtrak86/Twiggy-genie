import { addUserAddress, createEvalUserToken, deleteUserAddress, getUserProfile, listUserAddresses, loginUser, signupUser, updateUserProfile, } from '../services/auth.service.js';
import { createAddressSchema, evalTokenSchema, loginSchema, signupSchema, updateProfileSchema, } from '../validators/auth.validator.js';
export async function handleSignup(req, res, next) {
    try {
        const input = signupSchema.parse(req.body);
        const result = await signupUser(input);
        res.status(201).json(result);
    }
    catch (err) {
        next(err);
    }
}
export async function handleLogin(req, res, next) {
    try {
        const input = loginSchema.parse(req.body);
        const result = await loginUser(input);
        res.status(200).json(result);
    }
    catch (err) {
        next(err);
    }
}
export async function handleEvalToken(req, res, next) {
    try {
        const input = evalTokenSchema.parse(req.body ?? {});
        const { token } = await createEvalUserToken(input);
        res.status(200).json({ token });
    }
    catch (err) {
        next(err);
    }
}
export async function handleGetProfile(req, res, next) {
    try {
        const profile = await getUserProfile(req.user.id);
        res.status(200).json(profile);
    }
    catch (err) {
        next(err);
    }
}
export async function handleUpdateProfile(req, res, next) {
    try {
        const input = updateProfileSchema.parse(req.body);
        const user = await updateUserProfile(req.user.id, input);
        res.status(200).json({ user });
    }
    catch (err) {
        next(err);
    }
}
export async function handleListAddresses(req, res, next) {
    try {
        const addresses = await listUserAddresses(req.user.id);
        res.status(200).json({ addresses });
    }
    catch (err) {
        next(err);
    }
}
export async function handleAddAddress(req, res, next) {
    try {
        const input = createAddressSchema.parse(req.body);
        const address = await addUserAddress(req.user.id, input);
        res.status(201).json({ address });
    }
    catch (err) {
        next(err);
    }
}
export async function handleDeleteAddress(req, res, next) {
    try {
        await deleteUserAddress(req.user.id, req.params.addressId);
        res.status(200).json({ deleted: true });
    }
    catch (err) {
        next(err);
    }
}
