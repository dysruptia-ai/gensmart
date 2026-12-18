import { JwtPayload } from '../middleware/auth';

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
      org?: {
        id: string;
        name: string;
        slug: string;
        plan: string;
        subscription_status: string;
        is_suspended: boolean;
        /** web-92: suspendida a mano desde Admin (ella o su madre). Solo cambia el texto del 403. */
        suspended_by_admin?: boolean;
      };
    }
  }
}

export {};
