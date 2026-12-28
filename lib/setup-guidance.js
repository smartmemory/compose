/** Explain a blocked setup destination, leaving unexpected programming errors visible. */
export function setupProblem(error, command) {
  const skills = command === 'setup';
  const area = skills ? 'agent skills' : 'project settings and pipelines';
  const folder = skills ? 'agent skills folder' : 'project folder';
  let advice;
  if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) {
    advice = `Check that you can write to the ${folder}.`;
  } else if (['EEXIST', 'ENOTDIR', 'EISDIR'].includes(error.code)) {
    advice = `Check the ${folder} for a file where a directory is needed or a directory where a file is needed.`;
  } else if (['ENOSPC', 'EDQUOT'].includes(error.code)) {
    advice = `Free up space for the ${folder}.`;
  } else throw error;
  const place = error.dest || error.path;
  return `Could not finish installing ${area}${place ? ' at ' + place : ''}. ${advice} Run compose ${command} again.`;
}

/** Setup requires a successful install. Project initialization can continue without global skills. */
export function installSkills(install, optional = false) {
  try {
    return install() !== false;
  } catch (error) {
    const message = setupProblem(error, 'setup');
    if (optional) console.warn(`Warning: ${message}`);
    else console.error(message);
    return false;
  }
}
