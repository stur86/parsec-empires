/** One list per naming tradition: a sector draws from all of them. */
const PROPER = `
Achernar, Acrux, Adhara, Alcyone, Aldebaran, Algol, Altair, Antares, Arcturus, Bellatrix, Canopus,
Capella, Deneb, Electra, Fomalhaut, Hadar, Izar, Maia, Mimosa, Mira, Mizar, Polaris, Procyon,
Regulus, Rigel, Sadr, Saiph, Sirius, Spica, Thuban, Vega, Wezen,

Anansi, Astarte, Bastet, Ceridwen, Enkidu, Freya, Hesper, Inanna, Ixion, Izanagi, Juno, Lethe,
Mimir, Nergal, Oshun, Pallas, Pele, Perdita, Rangi, Saga, Sedna, Tethys, Tlaloc, Varuna, Xolotl,

Almaty, Bergen, Cusco, Dakar, Galway, Hobart, Ibadan, Karst, Kyoto, Lhasa, Malmo, Navarre, Ostrava,
Petra, Samarkand, Tarn, Thule, Tromso, Valparaiso, Wexford, Zanzibar,

Aryabhata, Brandt, Cassini, Farrow, Halley, Hypatia, Isolde, Leavitt, Messier, Noether, Quillon,
Sabine, Shen Kuo, Tycho, Ulugh Beg,

Ansible, Cinder, Corvid, Gallant, Halcyon, Kestrel, Lacuna, Meridian, Morrow, Nadir, Orison,
Parallax, Rook, Sorrel, Umbra, Verge, Yarrow, Zephyr`;

const COMPOUND = `
Tau Ceti, Eta Carinae, Beta Hydri, Zeta Tucanae, Iota Horologii, Chi Draconis, Rho Cancri,
Mu Arae, Psi Serpentis, Delta Pavonis, Nu Phoenicis, Xi Bootis, 61 Cygni, 82 Eridani, 70 Ophiuchi,
47 Ursae, 18 Scorpii, 107 Piscium,

New Cairo, New Hanoi, Port Amal, Port Sorrow, Fort Lagan, Mount Okoro, Nova Goa, Santa Ines,
Ibarra Prime, Osei Reach, Tanaka Gate, Vasquez Deep, Novak Landing, Last Harbour, Long Watch,
Cold Hearth, Far Lantern, Second Dawn, Quiet Light, Low Ember, Hope Deferred,

Gliese 581, Ross 128, Wolf 359, Lalande 21185, Luyten 726, Kruger 60, Kepler 442, Groombridge 34,
HD 40307, LHS 1140, GJ 1061, Struve 2398`;

const list = (text: string) => text.split(",").map((n) => n.trim());

/** Names fit to be the seat of Command. */
export const HOME_NAMES: readonly string[] = list(PROPER);
export const NAMES: readonly string[] = [...HOME_NAMES, ...list(COMPOUND)];
