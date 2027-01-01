import { openLivePatch, openMixer } from '@livepatch/panels';
import { connect } from '@livepatch/protocol';

const mixer = new URLSearchParams(location.search).get('mixer');
if (mixer === null) openLivePatch(document.body, connect());
else openMixer(document.body, connect(), mixer);
