export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 400, code = 'BAD_REQUEST', details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  badRequest: (msg = 'Requisição inválida') => new AppError(msg, 400, 'BAD_REQUEST'),
  unauthorized: (msg = 'Não autenticado') => new AppError(msg, 401, 'UNAUTHORIZED'),
  forbidden: (msg = 'Sem permissão para esta ação') => new AppError(msg, 403, 'FORBIDDEN'),
  notFound: (msg = 'Registro não encontrado') => new AppError(msg, 404, 'NOT_FOUND'),
  conflict: (msg = 'Conflito de estado') => new AppError(msg, 409, 'CONFLICT'),
  tooManyRequests: (msg = 'Muitas tentativas. Aguarde antes de tentar novamente') =>
    new AppError(msg, 429, 'TOO_MANY_REQUESTS'),
  paymentRequired: (msg = 'Assinatura em atraso: escrita bloqueada até regularização') =>
    new AppError(msg, 402, 'SUBSCRIPTION_PAST_DUE'),
  featureDisabled: (featureKey: string) =>
    new AppError(`Módulo "${featureKey}" não está habilitado no seu plano atual`, 403, 'FEATURE_DISABLED', {
      featureKey,
    }),
};
