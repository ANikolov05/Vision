import type { APIRoute, GetStaticPaths } from 'astro';
import { events } from '@/schema/load';

export const getStaticPaths = (() => [...events.keys()].map((id) => ({ params: { id } }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params }) => Response.json(events.get(params.id!));
