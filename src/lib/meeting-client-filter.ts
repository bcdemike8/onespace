import type { Prisma } from "@prisma/client";

/**
 * Which meetings count as a customer's, for the Meetings tab's customer
 * filter.
 *
 * A call that has been filed - logged to a project, or linked to one - is
 * that project's client's and nobody else's: the person who logged it has
 * already said whose it was. A call not filed yet goes by what the sync
 * worked out: the client it suggested, the project it suggested, or anyone
 * in the invite on one of the client's domains.
 *
 * `projectIds` and `domains` are the client's own, looked up by the caller,
 * because Meeting has no relation to either to filter through.
 */
export function meetingClientWhere(
  clientId: string,
  projectIds: string[],
  domains: string[],
): Prisma.MeetingWhereInput {
  const unfiled: Prisma.MeetingWhereInput[] = [{ suggestedClientId: clientId }];
  if (projectIds.length > 0) unfiled.push({ suggestedProjectId: { in: projectIds } });
  if (domains.length > 0) unfiled.push({ externalDomains: { hasSome: domains } });

  return {
    OR: [
      { project: { clientId } },
      { timeEntry: { project: { clientId } } },
      { projectId: null, timeEntryId: null, OR: unfiled },
    ],
  };
}
