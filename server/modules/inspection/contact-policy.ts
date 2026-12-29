export const CONTACT_KEY = 'inspection.department.contacts';
export const UNASSIGNED = '未分配部门';
export interface Binding { name:string|null; openId:string|null; version:string }
export type Book = Map<string,Binding>;
export const readBook = (value?:string|null):Book => new Map(value ? JSON.parse(value) : []);
export const departmentKey = (department?:string|null) => department?.trim() || UNASSIGNED;
export function resolveBinding(book:Book,department:string|null,legacyName:string|null,
  people: {name:string;openId:string|null}[]):Binding {
  const entry = book.get(departmentKey(department));
  if (entry) return entry;
  const name = legacyName?.trim() || null;
  return {name,openId:name ? people.find(p=>p.name===name)?.openId ?? null : null,version:'legacy'};
}
export function matchesRoute(binding:Binding,route:{name:string;openId:string;contactVersion?:string}) {
  return !!binding.openId && binding.name===route.name && binding.openId===route.openId &&
    (route.contactVersion ?? 'legacy')===binding.version;
}
