'use strict';

function sid(name) {
  return String(name || '').split(/[-_]/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join('');
}

function generate(template) {
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: `${sid(template.name)}MinimalAccess`,
        Effect: 'Allow',
        Action: [...template.actions],
        Resource: [...template.resources]
      }
    ]
  };
}

module.exports = { generate, sid };
