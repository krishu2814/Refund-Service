const crypto = require('crypto');
const JWT = require('jsonwebtoken');
const { SECRET_TOKEN, INTERNAL_SERVICE_SECRET } = require('../config/serverConfig');

const hasValidInternalKey = (req) => {
    const provided = req.headers['x-internal-service-key'];
    if (!INTERNAL_SERVICE_SECRET || !provided || typeof provided !== 'string') {
        return false;
    }
    const expectedBuf = Buffer.from(INTERNAL_SERVICE_SECRET);
    const providedBuf = Buffer.from(provided);
    if (expectedBuf.length !== providedBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
};

const AuthenticUser = (req, res, next) => {
    try {
        const forwardedId = req.headers['x-user-id'];
        const forwardedRole = req.headers['x-user-role'];
        const forwardedEmail = req.headers['x-user-email'];

        // Only trust forwarded identity headers when authenticated via internal service key
        if (forwardedId && hasValidInternalKey(req)) {
            req.user = {
                id: forwardedId,
                userId: forwardedId,
                _id: forwardedId,
                email: forwardedEmail,
                role: forwardedRole || 'customer'
            };
            return next();
        }

        const authHeader = req.headers['authorization'];
        if (!authHeader) {
            return res.status(401).json({
                success: false,
                message: 'Authorization header is missing'
            });
        }

        const token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : authHeader;

        if (!token) {
            return res.status(401).json({
                success: false,
                message: 'Access token is missing'
            });
        }

        const decoded = JWT.verify(token, SECRET_TOKEN);
        if (!decoded) {
            return res.status(401).json({
                success: false,
                message: 'Invalid access token'
            });
        }

        req.user = {
            id: decoded.id || decoded.userId || decoded._id,
            userId: decoded.id || decoded.userId || decoded._id,
            _id: decoded.id || decoded.userId || decoded._id,
            email: decoded.email,
            role: decoded.role
        };
        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired access token',
            error: error.message
        });
    }
};

const requireRole = (...allowedRoles) => {
    return (req, res, next) => {
        const userRole = req.user?.role;
        if (!userRole || !allowedRoles.includes(userRole)) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden: insufficient permissions',
                errorCode: 'FORBIDDEN',
                data: {}
            });
        }
        return next();
    };
};

module.exports = AuthenticUser;
module.exports.AuthenticUser = AuthenticUser;
module.exports.requireRole = requireRole;
