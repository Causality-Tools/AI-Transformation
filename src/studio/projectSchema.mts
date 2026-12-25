// The shape of a project file (*.ai-project.json), as a JSON Schema. It is the one source: scripts/build.mjs writes it
// to schemas/ for VS Code's own hints and underlines, and `check` below reads the same object, so the two agree. What a
// schema cannot say, such as folders that overlap, is in projectFile.mts.
//
// A message never repeats the value it refuses: an address can have a token in it.

export type Path = readonly (string | number)[];

export interface Problem {
  path: Path;
  message: string;
  /** Whether the schema says it too, so VS Code already underlines it. */
  inSchema: boolean;
}

/** The part of JSON Schema (draft 7) used here, with VS Code's own two message keywords. */
export interface Schema {
  $schema?: string;
  title?: string;
  description?: string;
  type?: 'object' | 'array' | 'string' | 'integer' | 'boolean';
  const?: string | number;
  enum?: readonly string[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  items?: Schema;
  maxItems?: number;
  properties?: Readonly<Record<string, Schema>>;
  required?: readonly string[];
  additionalProperties?: false | Schema;
  propertyNames?: Schema;
  maxProperties?: number;
  /** Object schemas told apart by the constant in their `type`. */
  oneOf?: readonly Schema[];
  default?: boolean;
  defaultSnippets?: readonly { label: string; description?: string; body: unknown }[];
  errorMessage?: string;
  patternErrorMessage?: string;
}

export const SCHEMA_VERSION = 1;
export const CLASSIFICATIONS = ['internal', 'client-confidential', 'restricted'] as const;
export const AZURE_DEVOPS = 'azure-devops-services';
export const GITHUB = 'github';
const PROVIDER_TYPES = `Use "${AZURE_DEVOPS}" or "${GITHUB}".`;

// Lower case only, so two ids never differ by case alone.
export const ID = '^[a-z0-9][a-z0-9-]{0,39}$';
// No control or invisible characters, and no space at either end.
export const NAME = '^(?! )[^\\p{C}]{1,100}(?<! )$';
const ORGANISATION = '[A-Za-z0-9][A-Za-z0-9-]{0,49}';
// Azure DevOps names may have spaces, written %20. No other % code, so nothing can be hidden in one.
const ADO_NAME = '(?:[A-Za-z0-9_-]|%20)(?:[A-Za-z0-9._-]|%20){0,99}';
const GITHUB_REPOSITORY = '(?!\\.{1,2}(?:\\.git)?$)[A-Za-z0-9._-]{1,100}';
const FOLDER = '[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,62}[A-Za-z0-9_-])?';

/** An address the product may fetch from: https, one of two hosts, the host's own shape, and nothing else in it. */
export const REMOTE = `^https://(?:dev\\.azure\\.com/${ORGANISATION}/${ADO_NAME}/_git/${ADO_NAME}|github\\.com/${ORGANISATION}/${GITHUB_REPOSITORY})$`;
/** Plain folder names joined by "/": never "..", a drive, a leading "/" or "\\", or a hidden folder such as .git. */
export const FOLDER_PATH = `^${FOLDER}(?:/${FOLDER}){0,9}$`;
const BRANCH = '^(?!.*(?:\\.\\.|//|/\\.|\\.lock$|[./]$))[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$';

const id = (description: string): Schema => ({
  type: 'string',
  description,
  pattern: ID,
  patternErrorMessage: 'Use 1 to 40 lower-case letters, digits or dashes, starting with a letter or digit.',
});
const name = (description: string): Schema => ({
  type: 'string',
  description,
  pattern: NAME,
  patternErrorMessage: 'Use 1 to 100 ordinary characters, with no space at either end.',
});
const provider = id('Which provider it is on: one of the names under "providers".');

/** Something to fetch: a wiki or a code repository. */
const checkout = (what: string): Schema => ({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'provider', 'remote', 'path', 'branch'],
  properties: {
    id: id(`A short name for the ${what}, different from every other wiki and repository in this file.`),
    provider,
    remote: {
      type: 'string',
      description: `The ${what}’s clone address, such as https://dev.azure.com/organisation/project/_git/repository or https://github.com/owner/repository.git. Azure DevOps often puts the organisation’s name and an @ before dev.azure.com: leave them out. Write a space as %20.`,
      pattern: REMOTE,
      patternErrorMessage:
        'Use an https:// address with no name, password or token before an @, and a space as %20, such as https://dev.azure.com/organisation/project/_git/repository or https://github.com/owner/repository.git.',
    },
    path: {
      type: 'string',
      description: `The folder it goes in, inside the project’s own folder, such as ${what === 'wiki' ? 'wiki' : 'repos/frontend'}.`,
      pattern: FOLDER_PATH,
      patternErrorMessage: 'Use a folder inside the project, such as repos/frontend: letters, digits, dots, dashes and underscores.',
    },
    branch: {
      type: 'string',
      description: what === 'wiki' ? 'The branch to read: usually wikiMaster on Azure DevOps and master on GitHub.' : 'The branch to start from, such as main.',
      pattern: BRANCH,
      patternErrorMessage: 'Use a plain branch name, such as main or release/2.0.',
    },
    required: {
      type: 'boolean',
      description: 'Whether the project needs it to open. True when left out.',
      default: true,
    },
  },
});

const EXAMPLE = {
  schemaVersion: SCHEMA_VERSION,
  projectId: '${1:my-project}',
  displayName: '${2:My project}',
  classification: '${3|internal,client-confidential,restricted|}',
  providers: { ado: { type: AZURE_DEVOPS, organization: '${4:organisation}', project: '${5:project}' } },
  wikis: [
    {
      id: 'wiki',
      provider: 'ado',
      remote: 'https://dev.azure.com/${4:organisation}/${5:project}/_git/${5:project}.wiki',
      path: 'wiki',
      branch: 'wikiMaster',
    },
  ],
  repositories: [],
};

export const PROJECT_SCHEMA: Schema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'AI Transformation project',
  description: 'What a project is made of and where each part lives. It holds no passwords, tokens or commands.',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'projectId', 'displayName', 'classification', 'providers', 'wikis', 'repositories'],
  defaultSnippets: [{ label: 'New project', description: 'A project with one Azure DevOps wiki, to fill in', body: EXAMPLE }],
  properties: {
    schemaVersion: {
      const: SCHEMA_VERSION,
      description: 'The version of this file format.',
      errorMessage: 'This version of AI Transformation reads schemaVersion 1. If the file has a higher number, update the extension.',
    },
    projectId: id('A short name for the project that never changes.'),
    displayName: name('The project’s name, as people see it.'),
    classification: {
      type: 'string',
      enum: CLASSIFICATIONS,
      description: 'How confidential the project is. “restricted” turns Status off, so its repositories are not given to Claude Code. It protects nothing else.',
      errorMessage: 'Use internal, client-confidential or restricted.',
    },
    providers: {
      type: 'object',
      description: 'Where the project’s parts live. Each has a short name that the rest of the file uses.',
      maxProperties: 10,
      propertyNames: id('A short name for the provider.'),
      additionalProperties: {
        oneOf: [
          {
            type: 'object',
            description: 'Azure DevOps, in the cloud (dev.azure.com).',
            additionalProperties: false,
            required: ['type', 'organization', 'project'],
            properties: {
              type: { const: AZURE_DEVOPS, description: 'Azure DevOps, in the cloud.', errorMessage: PROVIDER_TYPES },
              organization: {
                type: 'string',
                description: 'The organisation, as in https://dev.azure.com/organisation.',
                pattern: `^${ORGANISATION}$`,
                patternErrorMessage: 'Use the organisation’s name as it is in its address: letters, digits and dashes.',
              },
              project: name('The Azure DevOps project whose backlog and pipelines these are: its name, or its ID.'),
            },
          },
          {
            type: 'object',
            description: 'GitHub (github.com).',
            additionalProperties: false,
            required: ['type', 'owner'],
            properties: {
              type: { const: GITHUB, description: 'GitHub.', errorMessage: PROVIDER_TYPES },
              owner: {
                type: 'string',
                description: 'The organisation or person, as in https://github.com/owner.',
                pattern: `^${ORGANISATION}$`,
                patternErrorMessage: 'Use the owner’s name as it is in its address: letters, digits and dashes.',
              },
            },
          },
        ],
      },
    },
    wikis: { type: 'array', description: 'The project’s wikis. May be empty.', maxItems: 20, items: checkout('wiki') },
    repositories: { type: 'array', description: 'The project’s code repositories. May be empty.', maxItems: 100, items: checkout('repository') },
    backlog: {
      type: 'object',
      description: 'Where the project’s work items are: a team’s sprint on Azure DevOps, one repository’s issues on GitHub, or the Backlog pages of one of its wikis. The Backlog page can choose it for you.',
      additionalProperties: false,
      required: ['provider'],
      properties: {
        provider,
        team: name('The Azure DevOps team whose iterations to follow: its name, or its ID. The project’s default team when left out.'),
        repository: id('For a backlog on GitHub: the id of the repository in this file whose issues it is.'),
        wiki: id('For a backlog kept in a wiki: the id of the wiki in this file whose Backlog pages it is.'),
      },
    },
    pipelines: {
      type: 'array',
      description: 'The pipelines to show.',
      maxItems: 100,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['provider', 'definitionId', 'label'],
        properties: {
          provider,
          definitionId: {
            type: 'integer',
            description: 'The pipeline’s number: definitionId in its web address.',
            minimum: 1,
            maximum: 2147483647,
            errorMessage: 'Use the pipeline’s number: definitionId in its web address.',
          },
          label: name('The pipeline’s name, as people see it.'),
        },
      },
    },
  },
};

const TYPES: Record<NonNullable<Schema['type']>, { is: (x: unknown) => boolean; words: string }> = {
  object: { is: (x) => typeof x === 'object' && x !== null && !Array.isArray(x), words: 'a group of fields in { }' },
  array: { is: Array.isArray, words: 'a list in [ ]' },
  string: { is: (x) => typeof x === 'string', words: 'text in quotes' },
  integer: { is: Number.isInteger, words: 'a whole number' },
  boolean: { is: (x) => typeof x === 'boolean', words: 'true or false' },
};

/** Every way a value strays from a schema. It understands the keywords in `Schema` and no others. */
export function check(schema: Schema, value: unknown, path: Path = []): Problem[] {
  const wrong = (message: string, at: Path = path): Problem[] => [{ path: at, message, inSchema: true }];

  if (schema.oneOf) {
    const type = TYPES.object.is(value) ? (value as Record<string, unknown>).type : undefined;
    const branch = schema.oneOf.find((s) => s.properties?.type?.const === type);
    if (branch) return check(branch, value, path);
    const choices = schema.oneOf.map((s) => `"${s.properties?.type?.const}"`).join(' or ');
    return wrong(`This needs a "type": ${choices}.`);
  }
  if (schema.const !== undefined && value !== schema.const) return wrong(schema.errorMessage ?? `This must be ${JSON.stringify(schema.const)}.`);
  if (schema.type && !TYPES[schema.type].is(value)) return wrong(schema.errorMessage ?? `This must be ${TYPES[schema.type].words}.`);
  if (schema.enum && !schema.enum.includes(value as string)) return wrong(schema.errorMessage ?? `Use one of: ${schema.enum.join(', ')}.`);
  if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value as string)) return wrong(schema.patternErrorMessage ?? 'This is not in the right form.');
  if ((schema.minimum !== undefined && (value as number) < schema.minimum) || (schema.maximum !== undefined && (value as number) > schema.maximum)) {
    return wrong(schema.errorMessage ?? 'This number is out of range.');
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return wrong(`This list can have at most ${schema.maxItems} entries.`);
    return schema.items ? value.flatMap((v, i) => check(schema.items!, v, [...path, i])) : [];
  }
  if (!TYPES.object.is(value)) return [];

  const object = value as Record<string, unknown>;
  const keys = Object.keys(object);
  if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) return wrong(`There can be at most ${schema.maxProperties} of these.`);
  const missing = (schema.required ?? []).filter((k) => !Object.hasOwn(object, k)).flatMap((k) => wrong(`"${k}" is missing.`));
  const found = keys.flatMap((key) => {
    const at = [...path, key];
    const named = schema.propertyNames ? check({ ...schema.propertyNames, type: undefined }, key, at) : [];
    if (named.length) return named;
    const known = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : schema.additionalProperties;
    if (known === false) return wrong('There is no such field here. If the file was written for a newer version of AI Transformation, update the extension.', at);
    return known ? check(known, object[key], at) : [];
  });
  return [...missing, ...found];
}
