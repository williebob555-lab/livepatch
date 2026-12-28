import { openBench } from '@livepatch/bench';
import { connect } from '@livepatch/protocol';

openBench(document.body, connect());
