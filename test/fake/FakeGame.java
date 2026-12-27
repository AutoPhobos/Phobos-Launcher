import java.util.Arrays;
import javax.swing.JFrame;

/** Stands in for Minecraft in tests: prints what the real one prints, then does what the player name says. */
public class FakeGame {
    static void say(String s) {
        System.out.println("[12:00:00] [main/INFO]: " + s);
    }

    public static void main(String[] args) throws Exception {
        String name = args[Arrays.asList(args).indexOf("--username") + 1];
        say("Setting user: " + name);
        for (int i = 0; i < 8; i++) say("Loading " + i);
        System.out.println("[12:00:00] [main/ERROR]: harmless java.lang.NoClassDefFoundError: optional/Thing");
        Thread.sleep(200);
        if (name.startsWith("Win")) {
            JFrame f = new JFrame("Minecraft 1.12.2");
            f.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
            f.setSize(640, 360);
            f.setVisible(true);
        }
        say("Sound engine started");
        if (name.startsWith("Crash")) {
            Thread.sleep(100);
            System.out.println("java.lang.OutOfMemoryError: Java heap space");
            System.exit(1);
        }
        if (name.startsWith("Alt")) {
            Thread.sleep(300);
            say("Logged in as Kallisto");
        }
        if (name.startsWith("Quit")) {
            Thread.sleep(300);
            System.exit(0);
        }
        Thread.sleep(600_000);
    }
}
