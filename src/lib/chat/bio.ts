export function stripBioHeadings(bio: string): string {
  return bio.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
}
