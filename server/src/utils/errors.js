export class AppError extends Error {
    constructor(statusCode, code, message, details) {
        super(message);
        this.name = this.constructor.name;
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}
export class BadRequestError extends AppError {
    constructor(message, code = 'BAD_REQUEST', details) {
        super(400, code, message, details);
    }
}
export class UnauthorizedError extends AppError {
    constructor(message = 'Authentication required', code = 'UNAUTHORIZED') {
        super(401, code, message);
    }
}
export class ForbiddenError extends AppError {
    constructor(message = 'Access denied', code = 'FORBIDDEN') {
        super(403, code, message);
    }
}
export class NotFoundError extends AppError {
    constructor(message = 'Resource not found', code = 'NOT_FOUND') {
        super(404, code, message);
    }
}
export class ConflictError extends AppError {
    constructor(message, code = 'CONFLICT', details) {
        super(409, code, message, details);
    }
}
export class GuardrailViolationError extends AppError {
    constructor(code, message, details) {
        super(422, code, message, details);
    }
}
