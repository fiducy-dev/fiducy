import { buildWindowSite, readWindowConfiguration } from '../src/site.ts';

const directory = `${import.meta.dir}/../.vercel/output`;
await buildWindowSite(readWindowConfiguration(process.env), directory);
