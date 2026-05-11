const { ZodError } = require('zod');

const validate = (schema, source = 'body') => (req, res, next) => {
  try {
    req[source] = schema.parse(req[source]);
    return next();
  } catch (err) {
    if (err instanceof ZodError) {
      err.statusCode = 422;
      err.source = source; // lightweight context, no deep mutation
    }
    return next(err);
  }
};

module.exports = validate;