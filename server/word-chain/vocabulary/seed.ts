import raw from '#vocabulary-catalog';
import type {Candidate} from './types';
import {sources} from './sources';
import {evidenceFor} from './collect';
const data=raw as unknown as {rows:[Candidate,string][];manifest:{version:string;createdAt:string;sources:Record<string,unknown>;firstSeen?:Record<string,string>}};
export const seedManifest=data.manifest;
export const seedRows=data.rows.map(([candidate,id])=>({candidate,evidence:[evidenceFor(sources.find(s=>s.id===id)!,candidate,data.manifest.createdAt)]}));
