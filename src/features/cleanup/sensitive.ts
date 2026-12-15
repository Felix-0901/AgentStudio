// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
// Match filenames only. No file contents are read.

/** Templates are meant to be committed: `.env.example`, `.npmrc.sample`, `terraform.tfvars.example` */
const TEMPLATE_SUFFIXES = ['.example', '.sample', '.template', '.dist', '.defaults', '.tmpl']

/** Exact names (lower case) and the rule they are shown as */
const SECRET_NAMES: Record<string, string> = {
  '.env': '.env',
  id_rsa: 'id_rsa',
  id_dsa: 'id_dsa',
  id_ecdsa: 'id_ecdsa',
  id_ed25519: 'id_ed25519',
  'credentials.json': 'credentials.json',
  '.npmrc': '.npmrc',
  '.pypirc': '.pypirc',
  '.netrc': '.netrc',
  '.htpasswd': '.htpasswd',
  '.git-credentials': '.git-credentials',
  '.pgpass': '.pgpass',
  'auth.json': 'auth.json',
  'secrets.yml': 'secrets.yml',
  'secrets.yaml': 'secrets.yaml',
  'secrets.json': 'secrets.json',
  'wp-config.php': 'wp-config.php'
}

/** Endings of private keys, key stores, password databases and Terraform state or variables */
const SECRET_ENDINGS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx', '.tfstate', '.tfstate.backup', '.tfvars', '.tfvars.json', '.ppk']

/** Start and end of a name, e.g. client_secret_123.apps.googleusercontent.com.json */
const SECRET_PATTERNS: readonly [string, string, string][] = [
  ['client_secret', '.json', 'client_secret*.json'],
  ['service-account', '.json', 'service-account*.json'],
  ['serviceaccount', '.json', 'serviceaccount*.json'],
  ['firebase-adminsdk', '.json', 'firebase-adminsdk*.json']
]

function secretRule(base: string, segments: readonly string[]): string | null {
  if (TEMPLATE_SUFFIXES.some((s) => base.endsWith(s))) return null
  const exact = Object.hasOwn(SECRET_NAMES, base) ? SECRET_NAMES[base] : null
  if (exact) return exact
  if (base.startsWith('.env.')) return '.env.*'
  if (base === 'credentials' && segments.length >= 2 && segments[segments.length - 2] === '.aws') return '.aws/credentials'
  if (base === 'config.json' && segments.length >= 2 && segments[segments.length - 2] === '.docker') return '.docker/config.json'
  // id_rsa.bak, id_ed25519.old: copies of a private key (the .pub files are fine)
  for (const key of ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']) if (base.startsWith(`${key}.`) && !base.endsWith('.pub')) return `${key}.*`
  for (const ending of SECRET_ENDINGS) if (base.endsWith(ending)) return `*${ending}`
  for (const [start, end, rule] of SECRET_PATTERNS) if (base.startsWith(start) && base.endsWith(end)) return rule
  return null
}

export function isSensitive(path: string): boolean {
  if (!path || path.endsWith('/')) return false
  const segments = path.toLowerCase().split('/')
  const base = segments[segments.length - 1].replace(/ +$/, '')
  return secretRule(base, segments) !== null
}
