import CryptoKit
import Foundation

struct BoardChallenge {
    enum Failure: Error { case invalidProof, wrongDevice }
    private struct Ready: Decodable {
        let type: String
        let key, signature: Data
    }

    private let nonce = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }

    func probe() throws -> Data {
        let bytes = try JSONEncoder().encode(["type": "probe", "nonce": nonce.base64EncodedString()])
        return try BoardWire.message(String(decoding: bytes, as: UTF8.self))
    }

    func verify(_ bytes: Data, pinnedKey: Data?) throws -> (key: Data, code: String) {
        let ready = try JSONDecoder().decode(Ready.self, from: bytes)
        guard ready.type == "ready" else { throw Failure.invalidProof }
        if let pinnedKey, pinnedKey != ready.key { throw Failure.wrongDevice }
        let board = try P256.Signing.PublicKey(x963Representation: ready.key)
        let signature = try P256.Signing.ECDSASignature(derRepresentation: ready.signature)
        let proof = SHA256.hash(data: nonce + ready.key)
        guard board.isValidSignature(signature, for: proof) else { throw Failure.invalidProof }
        // Both screens derive the comparison code independently from the signed digest.
        let prefix = proof.prefix(4).reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        return (ready.key, String(format: "%06u", prefix % 1_000_000))
    }
}
