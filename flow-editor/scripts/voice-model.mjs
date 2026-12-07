export const separationModels = new Map(Object.entries({
  scnet: {
    label: "SCNet",
    revision: "e71bcdb42bce1d62b7fae25ba90fcbcf90f73f46",
    sha256: "98228931494151762a1c4ab1ec7899a894b1f81fd4a509921a9d2f9bacc50845",
  },
  "scnet-large": {
    label: "SCNet-large",
    revision: "95f22d9e68f6cab78aef358f1a0de248d4edf805",
    sha256: "b2dc586a1e0e6c0afe4915e9057ea29111397b7bbf589edc3d85de91de79cd72",
  },
}));

export const preferredSeparationModel = "scnet-large";
