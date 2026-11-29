import { createOaSearchHandler } from '../server/oa-search.mjs';
export default { fetch: createOaSearchHandler(process.env) };
