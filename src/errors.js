/** Ошибка с HTTP-статусом и текстом для пользователя; обработчик в app.js отдаёт её клиенту как есть. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
