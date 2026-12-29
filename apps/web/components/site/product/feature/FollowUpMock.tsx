import WindowsMock from './WindowsMock';

/** La misma conversación en dos momentos: se enfría y, unas horas después, el agente la retoma. */
export default function FollowUpMock() {
  return (
    <WindowsMock
      id="productFollowUp"
      windows={[
        ['in', 'out', 'in'],
        ['out', 'in', 'out'],
      ]}
    />
  );
}
