#!/usr/bin/env node
/* Seeds the Spring 2027 intake, majors, document checklist, fees, country policy
   and workflow rules. Safe to run more than once: it only inserts what is missing.
   Works with both drivers: set SYCU_DB_DRIVER=postgres and DATABASE_URL for PostgreSQL. */
import * as store from '../server/store.js'
import { seedBrochure } from '../server/brochure.js'

const created = await seedBrochure({ get: store.get, all: store.all, run: store.run })
console.log(JSON.stringify({ driver: store.driver, created }, null, 2))
await store.close()
