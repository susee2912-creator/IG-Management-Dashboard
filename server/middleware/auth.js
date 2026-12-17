import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/env.js';
import { User } from '../models/User.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      email: user.email,
    },
    JWT_SECRET,
    { expiresIn: '12h' },
  );
}

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }

    const user = await User.findById(payload.sub);

    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Account is inactive or not found.' });
    }

    req.user = user;
    return next();
  } catch {
    return res.status(503).json({
      error: 'Authentication service is temporarily unavailable. Please try again.',
    });
  }
}

export function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Insufficient permissions for this action.',
      });
    }
    return next();
  };
}

export function userHasDepartmentAccess(user, departmentId, mode = 'read') {
  if (!user || !departmentId) return false;
  if (user.role === 'super_admin') return true;

  if (mode === 'write' && user.role === 'senior_management') {
    return false;
  }

  const assigned = user.assignedDepartments || [];
  if (assigned.includes('*')) {
    return true;
  }
  return assigned.includes(departmentId);
}

export function authorizeDepartmentAccess(mode = 'read') {
  return (req, res, next) => {
    const departmentId =
      req.params.departmentId || req.body?.departmentId || req.query?.departmentId;

    if (!departmentId) {
      return res.status(400).json({ error: 'Department ID is required.' });
    }

    if (!userHasDepartmentAccess(req.user, departmentId, mode)) {
      return res.status(403).json({
        error:
          mode === 'write'
            ? 'You do not have write permission for this department.'
            : 'You do not have permission to access this department.',
      });
    }

    return next();
  };
}
