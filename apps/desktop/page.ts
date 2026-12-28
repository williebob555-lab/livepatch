import { openLivePatch } from '@livepatch/panels';
import { connect } from '@livepatch/protocol';

openLivePatch(document.body, connect());
