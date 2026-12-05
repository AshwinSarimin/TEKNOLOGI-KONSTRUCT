/**
 * Returns the business units a user belongs to, sorted by name.
 *
 * @param groups - the user's groups, as Kubernetes sees them.
 * @param mapping - business unit (key) to group name (value).
 * @param adminBusinessUnit - members of this business unit get every
 *   business unit in the mapping.
 */
export function businessUnitsForGroups(
  groups: string[],
  mapping: Record<string, string>,
  adminBusinessUnit?: string
): string[] {
  const units = Object.keys(mapping).sort();
  const isAdmin =
    adminBusinessUnit !== undefined &&
    mapping[adminBusinessUnit] !== undefined &&
    groups.includes(mapping[adminBusinessUnit]);
  if (isAdmin) {
    return units;
  }
  return units.filter(unit => groups.includes(mapping[unit]));
}
