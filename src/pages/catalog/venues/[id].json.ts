import type { APIRoute, GetStaticPaths } from 'astro';
import { venues } from '@/schema/load';

export const getStaticPaths = (() => [...venues.keys()].map((id) => ({ params: { id } }))) satisfies GetStaticPaths;

/** Валидираната зала с попълнени стойности по подразбиране, за браузъра. */
export const GET: APIRoute = ({ params }) => Response.json(venues.get(params.id!));
