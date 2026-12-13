/* The PC maps in the ledger view's grammar (owner, 2026-11-13): run.js keeps its interface (build, setStep, setVariant, light, STEPS)
   and ledger-views.js (settlement-node's builder, byte for byte) draws. Two views: Evaluation (the ledger view's Pre-validation place: the PC
   model, off chain) and Enforcement (the ledger view's Settlement place: the Policy Wrapper opened on chain). The storyboard's four
   steps fold into them: Construction into Evaluation, Reporting into Enforcement (the records stay under the map).
   Global: window.PCV. Needs window.LDV. */
(function () {
  var STEPS = [['evaluate', 'Evaluation'], ['enforce', 'Enforcement']];
  var toLedgerView = function (step) { return step === 'enforce' || step === 'report' ? 'settle' : 'pre'; };
  window.PCV = {
    STEPS: STEPS,
    viewOf: function (step) { return step === 'enforce' || step === 'report' ? 'enforce' : 'evaluate'; },
    build: function (stage, spec) { return window.LDV.build(stage, spec); },
    setStep: function (S, step) { window.LDV.setView(S, toLedgerView(step)); },
    setVariant: function (S, id) { window.LDV.setVariant(S, id); },
    light: function (S, L) { window.LDV.light(S, L); },
  };
})();
