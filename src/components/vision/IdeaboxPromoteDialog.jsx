import React from 'react';
import IdeaPromotion from '../shared/IdeaPromotion.jsx';
import { useIdeaboxStore } from './useIdeaboxStore.js';

export default function IdeaboxPromoteDialog(props) {
  const { promoteIdea, previewPromotion, roadmap } = useIdeaboxStore();
  return <IdeaPromotion {...props} promoteIdea={promoteIdea} previewPromotion={previewPromotion} roadmap={roadmap} />;
}
