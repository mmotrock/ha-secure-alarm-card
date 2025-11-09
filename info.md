\# Secure Alarm Card



Custom Lovelace card for the Secure Alarm System integration.



\## Installation



This card is installed automatically via HACS.



\## Configuration

```yaml

type: custom:secure-alarm-card

entity: alarm\_control\_panel.secure\_alarm

entry\_points:

&nbsp; - entity\_id: lock.front\_door

&nbsp;   name: Front Door

&nbsp;   type: door

```



See \[README.md](README.md) for full documentation.

