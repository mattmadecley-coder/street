/** Public review sort choices are explicit; default ordering never depends on stars. */
export const REVIEW_SORT_OPTIONS=[
 {value:"photos",label:"Photos first"},
 {value:"newest",label:"Newest"},
 {value:"highest",label:"Highest rating"},
 {value:"lowest",label:"Lowest rating"},
] as const;
export type ReviewSort=(typeof REVIEW_SORT_OPTIONS)[number]["value"];
export const DEFAULT_REVIEW_SORT:ReviewSort="photos";
export function isReviewSort(value:unknown):value is ReviewSort{return REVIEW_SORT_OPTIONS.some(option=>option.value===value)}
