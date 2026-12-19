import AppKit
import Combine
import CoreBluetooth

@MainActor
final class BluetoothBridge: NSObject, ObservableObject {
    private enum Link: Equatable {
        case stopped(String), waitingForHost, searching, connecting, authenticating, confirming
        case syncing(newPairing: Bool), connected(pairedAt: Date?)
    }

    @Published private var link: Link = .stopped("Not connected")
    @Published private var savedID: UUID?
    var hasSavedDevice: Bool { savedID != nil }
    var isConnected: Bool {
        if case .connected = link { return true }
        return false
    }
    var pairedAt: Date? {
        guard case .connected(let date) = link else { return nil }
        return date
    }
    var isConnecting: Bool {
        if case .stopped = link { return false }
        return !isConnected
    }
    var status: String {
        switch link {
        case .stopped(let text): return text
        case .waitingForHost: return "Waiting for the local host…"
        case .searching: return "Looking for Prompty…"
        case .connecting: return "Connecting to Prompty…"
        case .authenticating: return hasSavedDevice ? "Reconnecting…" : "Enter the code on Prompty when macOS asks."
        case .confirming: return "Compare the code on your device."
        case .syncing: return "Syncing conversations…"
        case .connected: return "Connected over Bluetooth"
        }
    }

    private static let service = CBUUID(string: "BE53A400-34B7-4C9D-874E-67DA46A85EF6")
    private static let events = CBUUID(string: "BE53A401-34B7-4C9D-874E-67DA46A85EF6")
    private static let control = CBUUID(string: "BE53A402-34B7-4C9D-874E-67DA46A85EF6")
    private static let deviceKey = "pairedPeripheral"
    private static let reconnectDelay = Duration.seconds(2)
    private static let maximumPendingWrites = 1024
    private static let pausedKey = "devicePaused"

    private var manager: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var control: CBCharacteristic?
    private var wire = BoardWire()
    private var challenge: BoardChallenge?
    private var writes: [Data] = []
    private var relay: DeviceRelay?
    private var retry: Task<Void, Never>?
    private let session = URLSession(configuration: .ephemeral, delegate: LoopbackOnly(), delegateQueue: nil)

    private let host: HostClient
    private var availability: AnyCancellable?

    init(host: HostClient) {
        self.host = host
        super.init()
        availability = host.$connectedHost.sink { [weak self] endpoint in
            guard endpoint != nil, let self, self.link == .waitingForHost else { return }
            self.beginSearch()
        }
        let saved = UserDefaults.standard.dictionary(forKey: Self.deviceKey)
        savedID = (saved?["id"] as? String).flatMap(UUID.init)
        if hasSavedDevice && !UserDefaults.standard.bool(forKey: Self.pausedKey) {
            connect()
        }
    }

    func connect() {
        guard !isConnected && !isConnecting else { return }
        UserDefaults.standard.set(false, forKey: Self.pausedKey)
        if host.connectedRoots == nil {
            link = .waitingForHost
            return
        }
        beginSearch()
    }

    private func beginSearch() {
        link = .searching
        if let manager {
            centralManagerDidUpdateState(manager)
        } else {
            manager = CBCentralManager(delegate: self, queue: .main)
        }
    }

    func disconnect() {
        UserDefaults.standard.set(true, forKey: Self.pausedKey)
        stop("Disconnected")
    }

    func forget() {
        disconnect()
        savedID = nil
        UserDefaults.standard.removeObject(forKey: Self.deviceKey)
        link = .stopped("Not paired")
    }

    private func stop(_ reason: String, reconnect: Bool = false) {
        retry?.cancel()
        manager?.stopScan()
        if let peripheral {
            peripheral.delegate = nil
            manager?.cancelPeripheralConnection(peripheral)
        }
        peripheral = nil
        control = nil
        wire = BoardWire()
        challenge = nil
        writes.removeAll()
        relay?.close()
        relay = nil
        link = .stopped(reason)
        if reconnect && hasSavedDevice {
            retry = Task { [weak self] in
                do { try await Task.sleep(for: Self.reconnectDelay) } catch { return }
                self?.connect()
            }
        }
    }

    private func queue(_ packet: Data) {
        guard let peripheral, let control else { return }
        // A long ATT write would arrive as a single prepared write on the S3.
        let limit = min(peripheral.maximumWriteValueLength(for: .withoutResponse),
                        peripheral.maximumWriteValueLength(for: .withResponse))
        guard limit > 0, writes.count < Self.maximumPendingWrites else {
            stop("Bluetooth can't keep up.", reconnect: true)
            return
        }
        let start = writes.isEmpty
        for i in stride(from: 0, to: packet.count, by: limit) {
            writes.append(packet.subdata(in: i..<min(i + limit, packet.count)))
        }
        if start { peripheral.writeValue(writes[0], for: control, type: .withResponse) }
    }

    private func authorize(_ message: URLSessionWebSocketTask.Message, from device: CBPeripheral) throws {
        guard link == .authenticating, let challenge, case .string(let text) = message
        else { throw BoardWire.Failure.invalidFrame }
        self.challenge = nil
        let saved = UserDefaults.standard.dictionary(forKey: Self.deviceKey)
        let key = saved?["key"] as? Data
        if savedID != nil && key == nil { throw BoardChallenge.Failure.wrongDevice }
        let ready = try challenge.verify(Data(text.utf8), pinnedKey: key)
        let newPairing = savedID == nil
        if newPairing {
            link = .confirming
            let dialog = NSAlert()
            dialog.messageText = "Does Prompty show \(ready.code)?"
            dialog.informativeText = "Confirm the code on the display before sharing conversations and enabling voice prompts."
            dialog.addButton(withTitle: "Codes Match")
            dialog.addButton(withTitle: "Cancel")
            NSApp.activate()
            let result = dialog.runModal()
            guard peripheral === device, link == .confirming else { return }
            guard result == .alertFirstButtonReturn else { disconnect(); return }
            savedID = device.identifier
            UserDefaults.standard.set(["id": device.identifier.uuidString, "key": ready.key], forKey: Self.deviceKey)
        }
        do {
            guard let endpoint = host.connectedHost else { throw URLError(.notConnectedToInternet) }
            let request = try endpoint.request(device: true)
            relay = DeviceRelay(session: session, request: request, snapshot: { [weak self] in
                guard let self else { return }
                if !self.isConnected { self.link = .syncing(newPairing: newPairing) }
                self.queue($0)
            }, failed: { [weak self] in
                self?.stop("Host unavailable", reconnect: true)
            })
        } catch {
            stop("Open a project to connect.", reconnect: true)
        }
    }
}

extension BluetoothBridge: @preconcurrency CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard (isConnecting || isConnected), link != .waitingForHost else { return }
        switch central.state {
        case .poweredOn:
            if let savedID, let known = central.retrievePeripherals(withIdentifiers: [savedID]).first {
                start(known, central)
            } else {
                central.scanForPeripherals(withServices: [Self.service])
            }
        case .unauthorized: stop("Allow Prompty in System Settings under Privacy & Security, Bluetooth.")
        case .unsupported: stop("Bluetooth LE unavailable")
        case .poweredOff, .resetting:
            stop("Bluetooth is off")
            if hasSavedDevice { link = .searching }
        case .unknown: break
        @unknown default: stop("Bluetooth unavailable")
        }
    }

    private func start(_ device: CBPeripheral, _ central: CBCentralManager) {
        central.stopScan()
        peripheral = device
        device.delegate = self
        link = .connecting
        central.connect(device)
    }

    func centralManager(_ central: CBCentralManager, didDiscover device: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard link == .searching, savedID == nil || device.identifier == savedID else { return }
        start(device, central)
    }

    func centralManager(_ central: CBCentralManager, didConnect device: CBPeripheral) {
        guard device === peripheral else { return }
        device.discoverServices([Self.service])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect device: CBPeripheral, error: Error?) {
        guard device === peripheral else { return }
        stop("Could not connect to Prompty.", reconnect: true)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral device: CBPeripheral, error: Error?) {
        guard device === peripheral else { return }
        stop("Disconnected", reconnect: true)
    }
}

extension BluetoothBridge: @preconcurrency CBPeripheralDelegate {
    func peripheral(_ device: CBPeripheral, didDiscoverServices error: Error?) {
        guard device === peripheral else { return }
        guard error == nil, let service = device.services?.first(where: { $0.uuid == Self.service }) else {
            stop("Prompty service unavailable.", reconnect: error != nil)
            return
        }
        device.discoverCharacteristics([Self.events, Self.control], for: service)
    }

    func peripheral(_ device: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard device === peripheral else { return }
        guard error == nil, let found = service.characteristics,
              let events = found.first(where: { $0.uuid == Self.events && $0.properties.contains(.notify) }),
              let writer = found.first(where: { $0.uuid == Self.control && $0.properties.contains(.write) }) else {
            stop("Check the firmware on your device.", reconnect: error != nil)
            return
        }
        control = writer
        link = .authenticating
        device.setNotifyValue(true, for: events)
    }

    func peripheral(_ device: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard device === peripheral, characteristic.uuid == Self.events else { return }
        guard error == nil, characteristic.isNotifying else {
            stop("Pairing failed. Check the code and retry.", reconnect: true)
            return
        }
        guard link == .authenticating, challenge == nil else { return }
        let probe = BoardChallenge()
        challenge = probe
        do {
            queue(try probe.probe())
        } catch {
            stop("Could not start verification.")
        }
    }

    func peripheral(_ device: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard device === peripheral, characteristic.uuid == Self.events else { return }
        guard error == nil, let bytes = characteristic.value else {
            stop("Bluetooth interrupted.", reconnect: true)
            return
        }
        do {
            for message in try wire.receive(bytes) {
                if let relay { try relay.send(message) }
                else { try authorize(message, from: device) }
            }
        } catch {
            stop(after: error)
        }
    }

    func stop(after error: Error) {
        switch error {
        case BoardChallenge.Failure.wrongDevice:
            stop("The device identity changed. Forget it before pairing again.")
        case BoardChallenge.Failure.invalidProof:
            stop("Could not verify Prompty.")
        case URLError.networkConnectionLost:
            stop("Host unavailable", reconnect: true)
        default:
            stop("Invalid Bluetooth message.")
        }
    }

    func peripheral(_ device: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard device === peripheral, characteristic === control, !writes.isEmpty else { return }
        guard error == nil else {
            stop("Prompty couldn't receive an update.", reconnect: true)
            return
        }
        writes.removeFirst()
        if let next = writes.first {
            device.writeValue(next, for: characteristic, type: .withResponse)
        } else if case .syncing(let newPairing) = link {
            link = .connected(pairedAt: newPairing ? Date() : nil)
        }
    }
}
