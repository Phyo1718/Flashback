import { invoke } from '@forge/bridge';

/** Call a resolver; resolvers return { ok, data | error } so failures surface as readable messages. */
export async function call(name, payload) {
  const res = await invoke(name, payload);
  if (!res?.ok) throw new Error(res?.error ?? 'Something went wrong');
  return res.data;
}
