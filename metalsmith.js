import collections from '@metalsmith/collections';
import layouts from '@metalsmith/layouts';
import markdown from '@metalsmith/markdown';
import esbuild from '@pirxpilot/metalsmith-esbuild';
import lunr from '@pirxpilot/metalsmith-lunr-index';
import metalsmith from 'metalsmith';
import define from 'metalsmith-define';
import minimist from 'minimist';

import packageJson from './package.json' with { type: 'json' };

const { destination } = minimist(process.argv.slice(2));

/* exported locals */
const locals = {
  siteTitle: "America's Scenic Byways",
  siteDescription: "Descriptions, maps and links to related information for over 800 America's most scenic roads.",
  siteUrl: 'http://scenicbyways.info',
  email: 'contact@scenicbyways.info',
  furkotUrl: process.env.FURKOT_URL || 'https://trips.furkot.com',
  booksUrl: process.env.BOOKS_URL,
  js: 'js',
  colors: {
    'All-American Road': '#AB0534',
    'National Scenic Byway': '#003768',
    'National Forest Scenic Byway': '#006E24',
    'National Parkway': '#955A32',
    'Park Scenic Drive': '#955A32',
    'BLM Back Country Byway': '#007BFF',
    'Navajo Nation Scenic Byway': '#7F7F7F',
    'State Scenic Byway': '#E3BE16',
    'State Scenic Backway': '#7F7F7F',
    'Scenic Interstate Highway': '#7F7F7F',
    'Other Scenic Road': '#7F7F7F'
  },
  package: packageJson
};
locals.furkotLink = process.env.FURKOT_LINK || locals.furkotUrl;

const collectionsData = {
  byways: { pattern: ['byway/*'], refer: false, sortBy: 'name' },
  states: { pattern: ['state/*'], refer: false, sortBy: 'name' }
};

function setUrls(files) {
  Object.entries(files).forEach(([path, file]) => {
    const url = path.replace(/\.md$/, '.html');
    file.url = `/${url}`;
    file.slug = path.split('/').pop().split('.')[0];
  });
}

function handleYaml(files) {
  Object.keys(files).forEach(path => {
    if (path.endsWith('.yaml')) {
      const strippedPath = path.slice(0, -5);
      files[strippedPath] = files[path];
      delete files[path];
    }
  });
}

function handleJSON(files) {
  Object.keys(files).forEach(path => {
    if (path.endsWith('.json')) {
      const strippedPath = path.slice(0, -5);
      const file = files[path];
      Object.assign(file, JSON.parse(file.contents.toString()));
      file.contents = Buffer.allocUnsafe(0);
      files[`${strippedPath}.html`] = files[path];
      delete files[path];
    }
  });
}

function adjustProperties(files) {
  Object.values(files).forEach(file => {
    if (file.path) {
      delete file.path;
    }
    if (file.template) {
      file.layout = file.template;
      delete file.template;
    }
    if (file.layout) {
      file.layout += '.pug';
    }
    if (file.name) {
      // title is used by lunr
      file.title = file.name;
    }
  });
}

const names = [
  'All-American Road',
  'National Scenic Byway',
  'National Parkway',
  'Park Scenic Drive',
  'National Forest Scenic Byway',
  'BLM Back Country Byway',
  'Navajo Nation Scenic Byway'
];

function collectDesignations(_files, metalsmith) {
  function bywaysByDesignation(byways, names) {
    const designation2list = names.reduce((result, name) => {
      result[name] = [];
      return result;
    }, Object.create(null));

    // last by
    const others = designation2list[names[names.length - 1]];

    byways
      .filter(byway => !byway['part of'])
      .forEach(byway => {
        const { designations = [] } = byway;

        let addToOthers = true;

        designations.forEach(dsg => {
          const list = designation2list[dsg];
          if (list) {
            list.push(byway);
            addToOthers = false;
          }
        });

        if (addToOthers) {
          others.push(byway);
        }
      });

    Object.entries(designation2list).forEach(([designation, list]) => {
      if (!list.length) {
        delete designation2list[designation];
      }
    });
    return designation2list;
  }

  const metadata = metalsmith.metadata();
  metadata.states.forEach(({ name }) => {
    names.push(`${name} State Scenic Byway`);
    locals.colors[`${name} State Scenic Byway`] = locals.colors['State Scenic Byway'];
    names.push(`${name} State Scenic Backway`);
    locals.colors[`${name} State Scenic Backway`] = locals.colors['State Scenic Backway'];
  });
  names.push('Scenic Interstate Highway');
  names.push('Other Scenic Road');

  metadata.designations = bywaysByDesignation(metadata.byways, names);
}

function collectById(_files, metalsmith) {
  const metadata = metalsmith.metadata();

  function addBySlug(result, item) {
    result[item.slug] = item;
    return result;
  }

  function processByway(result, byway) {
    byway.designations ??= [names.at(-1)];
    const { id, states, designations } = byway;
    if (states.length === 1) {
      const state = metadata.statesById[states[0]];
      state.stateByways ??= {};
      designations.forEach(dsg => {
        state.stateByways[dsg] ??= [];
        state.stateByways[dsg].push(id);
      });
    } else {
      states.forEach(st => {
        const state = metadata.statesById[st];
        state.multistateByways ??= [];
        state.multistateByways.push(id);
      });
    }
    return addBySlug(result, byway);
  }

  function compareByways(a, b) {
    return metadata.bywaysById[a].name.localeCompare(metadata.bywaysById[b].name);
  }

  function sortByways(state) {
    const { stateByways, multistateByways } = state;
    state.stateByways = {};
    names.forEach(name => {
      if (stateByways[name]) {
        stateByways[name].sort(compareByways);
        state.stateByways[name] = stateByways[name];
      }
    });
    multistateByways?.sort(compareByways);
  }

  metadata.statesById = metadata.states.reduce(addBySlug, Object.create(null));
  metadata.bywaysById = metadata.byways.reduce(processByway, Object.create(null));
  metadata.states.forEach(sortByways);
}

const layoutOptions = {
  directory: 'templates',
  default: 'byway.pug',
  transform: 'pug'
};

const ms = metalsmith(import.meta.dirname)
  .env({ NODE_ENV: process.env.NODE_ENV })
  .source('contents')
  .destination(destination)
  .clean(false)
  .use(define(locals))
  .use(handleYaml)
  .use(handleJSON)
  .use(adjustProperties)
  .use(setUrls)
  .use(collections(collectionsData));

const path = process.env.OPTIONAL_PLUGIN_PATH;
if (path) {
  const module = await import(path);
  ms.use(module.default);
}

ms.use(collectDesignations)
  .use(collectById)
  .use(
    esbuild({
      entries: {
        'scripts/index': 'contents/scripts/index.js',
        'scripts/search': 'contents/scripts/search.js',
        'style/screen': 'contents/style/screen.css'
      },
      target: 'safari16'
    })
  )
  .use(
    markdown({
      globalRefs: {
        Furkot: locals.furkotLink
      }
    })
  )
  .use(
    lunr({
      pattern: ['byway/*.html', 'about.html'],
      refKey: 'url'
    })
  )
  .use(
    layouts({
      ...layoutOptions,
      pattern: '**/*.html'
    })
  )
  .use(
    layouts({
      ...layoutOptions,
      pattern: '**/*.xml',
      extname: '.xml'
    })
  );

ms.build(err => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
});
