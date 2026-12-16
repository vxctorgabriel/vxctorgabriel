// Lê os dados públicos do GitHub (GraphQL) e salva em profile/data/github.json.
// Uso: GITHUB_TOKEN=... node profile/fetch.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, 'data');
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN não definido: pulando a busca. Os cards vão usar dados de exemplo.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data;
}

const login = config.username;

const base = await gql(
  `query($login: String!) {
    user(login: $login) {
      createdAt
      avatarUrl(size: 400)
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      allRepos: repositories(ownerAffiliations: OWNER) { totalCount }
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`,
  { login },
);
const user = base.user;
if (!user) throw new Error(`Usuário ${login} não encontrado.`);

// Repositórios próprios (sem forks): estrelas e tamanho das linguagens.
let stars = 0;
const langSizes = new Map();
let after = null;
do {
  const page = await gql(
    `query($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false) {
          pageInfo { hasNextPage endCursor }
          nodes {
            stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name } }
            }
          }
        }
      }
    }`,
    { login, after },
  );
  const repos = page.user.repositories;
  for (const r of repos.nodes) {
    stars += r.stargazerCount;
    for (const e of r.languages.edges) {
      langSizes.set(e.node.name, (langSizes.get(e.node.name) ?? 0) + e.size);
    }
  }
  after = repos.pageInfo.hasNextPage ? repos.pageInfo.endCursor : null;
} while (after);

// Contribuições de todos os anos, para commits totais e sequências.
const startYear = new Date(user.createdAt).getUTCFullYear();
const now = new Date();
let commits = 0;
const allDays = new Map();
for (let y = startYear; y <= now.getUTCFullYear(); y++) {
  const from = new Date(Date.UTC(y, 0, 1)).toISOString();
  const to = y === now.getUTCFullYear() ? now.toISOString() : new Date(Date.UTC(y, 11, 31, 23, 59, 59)).toISOString();
  const d = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar { weeks { contributionDays { date contributionCount } } }
        }
      }
    }`,
    { login, from, to },
  );
  const c = d.user.contributionsCollection;
  commits += c.totalCommitContributions;
  for (const w of c.contributionCalendar.weeks) {
    for (const day of w.contributionDays) allDays.set(day.date, day.contributionCount);
  }
}

const calendar = user.contributionsCollection.contributionCalendar.weeks.flatMap((w) =>
  w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })),
);

await mkdir(dataDir, { recursive: true });

// Avatar, para o cabeçalho em pixel art quando não houver foto em profile/.
let avatar = null;
try {
  const img = await fetch(user.avatarUrl);
  if (img.ok) {
    await writeFile(path.join(dataDir, 'avatar.png'), Buffer.from(await img.arrayBuffer()));
    avatar = 'avatar.png';
  }
} catch (err) {
  console.log(`Não consegui baixar o avatar: ${err.message}`);
}

const out = {
  fetchedAt: new Date().toISOString(),
  login,
  createdAt: user.createdAt,
  avatar,
  stats: {
    commits,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: user.allRepos.totalCount,
    followers: user.followers.totalCount,
  },
  languages: [...langSizes].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
  calendar,
  calendarTotal: user.contributionsCollection.contributionCalendar.totalContributions,
  allDays: [...allDays].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)),
};

await writeFile(path.join(dataDir, 'github.json'), JSON.stringify(out, null, 2));
console.log(`Dados salvos: ${calendar.length} dias, ${out.languages.length} linguagens, ${commits} commits.`);
