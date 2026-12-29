import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { bindContext, withOrigin, withSystemContext } from '../config/rls-context';

const ID_SEGMENT = /\/(?:[0-9a-f]{8}-[0-9a-f-]{27}|[^/]{24,}|\d+)(?=\/|$)/gi;

/** Anota la ruta (sin ids, tokens ni parámetros) para el aviso de consultas sin contexto. */
export function requestOrigin(req: Request, _res: Response, next: NextFunction): void {
  withOrigin(`${req.method} ${req.path.replace(ID_SEGMENT, '/:id')}`, () => next());
}

/** El resto de la petición ve todas las organizaciones. Solo para rutas que no son de una (Admin, acceso…). */
export function systemContext(reason: string): RequestHandler {
  return (_req: Request, _res: Response, next: NextFunction): void => {
    withSystemContext(reason, () => next());
  };
}

/** Para middlewares que llaman a `next` desde los eventos del cuerpo (multer): ahí el contexto se pierde. */
export function keepContext(middleware: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    void middleware(req, res, bindContext(next) as NextFunction);
  };
}
