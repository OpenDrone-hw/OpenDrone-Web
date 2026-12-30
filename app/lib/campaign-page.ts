/**
 * The pre-order batch as the row of stages /preorder draws: what is done,
 * where it stands and what is still to come, from `content/campaign.json`.
 */
export type StageState = 'done' | 'now' | 'next';
export type CampaignStage = {key: string; state: StageState};

export function campaignStages(file: {stages: readonly string[]; stage: string}): CampaignStage[] {
  const at = file.stages.indexOf(file.stage);
  if (at < 0) throw new Error(`content/campaign.json: stage "${file.stage}" is not one of ${file.stages.join(', ')}`);
  return file.stages.map((key, i) => ({key, state: i < at ? 'done' : i === at ? 'now' : 'next'}));
}
