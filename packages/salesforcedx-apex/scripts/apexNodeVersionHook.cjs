'use strict';

exports.preVersionGeneration = proposedVersion => {
  const releaseType = process.env.RELEASE_TYPE;
  if (!['major', 'minor', 'patch'].includes(releaseType)) return proposedVersion;

  const { version } = require('../package.json');
  const [major, minor, patch] = version.split('.').map(Number);
  if (releaseType === 'major') return `${major + 1}.0.0`;
  if (releaseType === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};
