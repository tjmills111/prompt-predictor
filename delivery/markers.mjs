export const legacy = {version:1,open:'[AI draft]',close:'[End AI draft]'};
export const current = {version:3,open:'[AI draft]',close:'[End Prompt Predictor draft — Automatic context. Predictor drafted this from the preceding conversation without seeing any comments the user adds. The user may have read all, some or none of it. Interpret the message in the context of the evolving conversation and exercise independent judgment in advancing what the user is reaching for.]'};
export const previous = {version:2,open:'[AI-generated draft from Prompt Predictor]',close:'[End Prompt Predictor draft — Automatic context. Sending a draft can authorize work and delegate substantial judgment without implying personal endorsement of every premise. Read the whole message together, including any accompanying comments. Evaluate the ideas on their merits and act decisively within the scope of the request.]'};

export function matchesDraft({text,formatting}){
  const {body,version}=formatting??{};
  const m=version===3?current:version===2?previous:version===1?legacy:null;
  return !!m && !!body && text==='\n'+m.open+' '+body+'\n\n'+m.close+'\n\n';
}
