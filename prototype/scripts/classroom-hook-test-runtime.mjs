export async function withResourceStack(body) {
  const resources = [];
  const register = (value, close) => {
    resources.push({ value, close });
    return value;
  };

  let result;
  let primaryError;
  let hasPrimaryError = false;
  try {
    result = await body(register);
  } catch (error) {
    primaryError = error;
    hasPrimaryError = true;
  }

  const cleanupErrors = [];
  for (let index = resources.length - 1; index >= 0; index -= 1) {
    const resource = resources[index];
    try {
      await resource.close(resource.value);
    } catch (error) {
      cleanupErrors.push(error);
    }
  }

  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      hasPrimaryError ? [primaryError, ...cleanupErrors] : cleanupErrors,
      "Classroom hook test resource cleanup failed",
    );
  }
  if (hasPrimaryError) throw primaryError;
  return result;
}
