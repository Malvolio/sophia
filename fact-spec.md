
### Necessary

| Fact                     | Type          | Values / meaning                                                     |
| ------------------------ | ------------- | -------------------------------------------------------------------- |
| **birth-year**           | integer       | Four-digit year                                                      |
| **sex**                  | enum          | `female`, `male`, `intersex`                                         |
| **gender**               | enum          | `woman`, `man`, `nonbinary`, `other`                                 |
| **location**             | geography     | Separate geographic representation                                   |
| **relationship-status**  | enum          | `single`, `separated`, `divorced`, `widowed`, `married`, `partnered` |
| **relationship-model**   | enum          | `monogamous`, `open`, `polyamorous`                                  |
| **relationship-goal**    | enum set      | `marriage`, `long-term`, `short-term`, `casual`, `friendship`        |
| **number-of-children**   | integer       | 0 or greater                                                         |
| **more-children-wanted** | integer range | Inclusive minimum and maximum number of additional children desired  |



### Helpful

| Fact                        | Type     | Values / meaning                                                                                               |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| **height-cm**               | integer  | Height in centimeters                                                                                          |
| **build**                   | enum     | `very-slim`, `slim`, `average`, `athletic`, `muscular`, `stocky`, `heavy`                                      |
| **smoking**                 | enum     | `none`, `occasional`, `light`, `heavy`                                                                         |
| **alcohol**                 | enum     | `none`, `occasional`, `moderate`, `frequent`                                                                   |
| **recreational-drug-use**   | enum     | `none`, `occasional`, `regular`                                                                                |
| **religion**                | enum set | `none`, `spiritual`, `buddhist`, `christian`, `hindu`, `jewish`, `muslim`, `sikh`, `traditional-folk`, `other` |
| **religious-observance**    | enum     | `none`, `cultural`, `occasional`, `observant`, `strict`                                                        |
| **languages**               | enum set | ISO 639-1 two-letter codes                                                                                     |
| **education-level**         | enum     | `primary`, `secondary`, `vocational`, `some-college`, `bachelors`, `masters`, `doctorate`                      |
| **employment-status**       | enum     | `student`, `employed`, `self-employed`, `not-employed`, `homemaker`, `semi-retired`, `retired`                 |
| **marriage-goal**           | enum     | `want`, `open`, `do-not-want`                                                                                  |
| **cohabitation-goal**       | enum     | `want`, `open`, `do-not-want`                                                                                  |
| **willingness-to-relocate** | enum     | `none`, `local`, `domestic`, `international`                                                                   |


### Optional

| Fact                            | Type     | Values / meaning                                                                          |
| ------------------------------- | -------- | ----------------------------------------------------------------------------------------- |
| **exercise-frequency**          | enum     | `none`, `occasional`, `regular`, `frequent`                                               |
| **diet**                        | enum set | `omnivore`, `pescatarian`, `vegetarian`, `vegan`, `halal`, `kosher`, `other`              |
| **pets**                        | enum set | `none`, `dog`, `cat`, `bird`, `fish`, `reptile`, `small-mammal`, `other`                  |
| **living-with-children**        | enum     | `none`, `some`, `all`                                                                     |
| **caregiving-responsibilities** | enum set | `none`, `children`, `parent`, `partner`, `other-adult`                                    |
| **work-schedule**               | enum set | `standard-weekday`, `evenings`, `nights`, `weekends`, `rotating`, `irregular`, `flexible` |
| **housing-status**              | enum     | `with-family`, `shared`, `independent`                                                    |
| **income-band**                 | enum     | `low`, `lower-middle`, `middle`, `upper-middle`, `high`                                   |
| **financial-position**          | enum     | `dependent`, `self-supporting`, `comfortable`, `affluent`                                 |
| **mobility**                    | enum     | `unrestricted`, `somewhat-limited`, `substantially-limited`                               |
